package tj.rohid.phonebackup.ui

import android.app.Application
import android.content.Intent
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.google.android.gms.auth.api.signin.GoogleSignInAccount
import com.google.api.client.googleapis.extensions.android.gms.auth.GoogleAuthIOException
import com.google.api.client.googleapis.extensions.android.gms.auth.UserRecoverableAuthIOException
import com.google.api.client.googleapis.json.GoogleJsonResponseException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import tj.rohid.phonebackup.data.BackupFile
import tj.rohid.phonebackup.data.FileUtils
import tj.rohid.phonebackup.data.MediaSaver
import tj.rohid.phonebackup.data.StorageInfo
import tj.rohid.phonebackup.data.ThumbCache
import tj.rohid.phonebackup.drive.DriveServiceHelper
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.UnknownHostException

class MainViewModel(app: Application) : AndroidViewModel(app) {

    data class Transfer(
        val title: String,
        val fileName: String,
        val percent: Int
    )

    sealed interface Event {
        data class Message(val text: String) : Event
        data class AskDeleteOriginals(val uris: List<Uri>) : Event
        data class NeedAuth(val intent: Intent) : Event
    }

    private var drive: DriveServiceHelper? = null
    var accountEmail: String? = null
        private set
    val isSignedIn: Boolean get() = drive != null

    private val _files = MutableStateFlow<List<BackupFile>>(emptyList())
    val files: StateFlow<List<BackupFile>> = _files.asStateFlow()

    private val _loaded = MutableStateFlow(false)
    val loaded: StateFlow<Boolean> = _loaded.asStateFlow()

    private val _storage = MutableStateFlow<StorageInfo?>(null)
    val storage: StateFlow<StorageInfo?> = _storage.asStateFlow()

    private val _loading = MutableStateFlow(false)
    val loading: StateFlow<Boolean> = _loading.asStateFlow()

    private val _transfer = MutableStateFlow<Transfer?>(null)
    val transfer: StateFlow<Transfer?> = _transfer.asStateFlow()

    private val _token = MutableStateFlow<String?>(null)
    val token: StateFlow<String?> = _token.asStateFlow()

    private val _events = Channel<Event>(Channel.BUFFERED)
    val events = _events.receiveAsFlow()

    private val app: Application get() = getApplication()

    fun onSignedIn(account: GoogleSignInAccount) {
        val acc = account.account ?: return
        if (drive != null && accountEmail == account.email) return
        drive = DriveServiceHelper.create(app, acc)
        accountEmail = account.email
        _loaded.value = false
        refresh()
    }

    fun onSignedOut() {
        drive = null
        accountEmail = null
        _files.value = emptyList()
        _storage.value = null
        _token.value = null
        _loaded.value = false
    }

    fun refresh() {
        val helper = drive ?: return
        if (_loading.value) return
        viewModelScope.launch {
            _loading.value = true
            try {
                val list = helper.listFiles()
                _files.value = list
                _loaded.value = true
                _storage.value = helper.storageInfo(list)
                if (_token.value == null) _token.value = helper.accessToken()
            } catch (e: UserRecoverableAuthIOException) {
                _events.send(Event.NeedAuth(e.intent))
            } catch (e: Exception) {
                _events.send(Event.Message("Рӯйхат гирифта нашуд: ${e.readable()}"))
            } finally {
                _loading.value = false
            }
        }
    }

    fun uploadFiles(uris: List<Uri>) {
        val helper = drive ?: return
        if (_transfer.value != null) {
            viewModelScope.launch { _events.send(Event.Message("Интизор шавед — интиқоли дигар идома дорад")) }
            return
        }
        viewModelScope.launch {
            val uploaded = mutableListOf<Uri>()
            for ((index, uri) in uris.withIndex()) {
                val meta = withContext(Dispatchers.IO) { FileUtils.query(app, uri) }
                _transfer.value = Transfer(
                    title = "Боргузорӣ ба Drive ${index + 1}/${uris.size}",
                    fileName = meta.name,
                    percent = 0
                )
                try {
                    val input = withContext(Dispatchers.IO) { app.contentResolver.openInputStream(uri) }
                        ?: throw IOException("файл кушода нашуд")
                    val result = input.use { stream ->
                        helper.upload(stream, meta.name, meta.mime, meta.size) { p ->
                            _transfer.update { it?.copy(percent = p) }
                        }
                    }
                    if (result.isImage || result.isVideo) {
                        withContext(Dispatchers.IO) { ThumbCache.save(app, uri, result.id) }
                    }
                    uploaded += uri
                    _files.update { listOf(result) + it }
                } catch (e: UserRecoverableAuthIOException) {
                    _events.send(Event.NeedAuth(e.intent))
                    break
                } catch (e: Exception) {
                    _events.send(Event.Message("«${meta.name}» бор нашуд: ${e.readable()}"))
                }
            }
            _transfer.value = null
            refresh()
            if (uploaded.isNotEmpty()) {
                _events.send(Event.AskDeleteOriginals(uploaded))
            }
        }
    }

    fun restore(file: BackupFile) {
        val helper = drive ?: return
        if (_transfer.value != null) {
            viewModelScope.launch { _events.send(Event.Message("Интизор шавед — интиқоли дигар идома дорад")) }
            return
        }
        viewModelScope.launch {
            _transfer.value = Transfer("Барқароркунӣ ба телефон", file.name, 0)
            try {
                val location = MediaSaver.save(app, file.name, file.mimeType) { out ->
                    helper.download(file.id, file.size, out) { p ->
                        _transfer.update { it?.copy(percent = p) }
                    }
                }
                _events.send(Event.Message("«${file.name}» барқарор шуд → $location"))
            } catch (e: UserRecoverableAuthIOException) {
                _events.send(Event.NeedAuth(e.intent))
            } catch (e: Exception) {
                _events.send(Event.Message("Барқарор нашуд: ${e.readable()}"))
            } finally {
                _transfer.value = null
            }
        }
    }

    fun deleteFromDrive(file: BackupFile) {
        val helper = drive ?: return
        viewModelScope.launch {
            try {
                helper.delete(file.id)
                ThumbCache.delete(app, file.id)
                _files.update { list -> list.filter { it.id != file.id } }
                _storage.value = helper.storageInfo(_files.value)
                _events.send(Event.Message("«${file.name}» аз Google Drive нест карда шуд"))
            } catch (e: UserRecoverableAuthIOException) {
                _events.send(Event.NeedAuth(e.intent))
            } catch (e: Exception) {
                _events.send(Event.Message("Нест нашуд: ${e.readable()}"))
            }
        }
    }

    private fun Throwable.readable(): String = when (this) {
        is GoogleJsonResponseException -> details?.message ?: message ?: "хатои сервер"
        is GoogleAuthIOException ->
            "иҷозати Google Drive нест (${cause?.message ?: message}). " +
                "Танзимоти OAuth-ро дар Google Cloud санҷед."
        is UnknownHostException -> "интернет пайваст нест"
        is SocketTimeoutException -> "вақти интизорӣ гузашт, интернетро санҷед"
        else -> message ?: javaClass.simpleName
    }
}
