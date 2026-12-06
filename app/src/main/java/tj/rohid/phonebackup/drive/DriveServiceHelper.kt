package tj.rohid.phonebackup.drive

import android.accounts.Account
import android.content.Context
import com.google.api.client.googleapis.extensions.android.gms.auth.GoogleAccountCredential
import com.google.api.client.googleapis.media.MediaHttpDownloader
import com.google.api.client.googleapis.media.MediaHttpUploader
import com.google.api.client.http.HttpRequestInitializer
import com.google.api.client.http.InputStreamContent
import com.google.api.client.http.javanet.NetHttpTransport
import com.google.api.client.json.gson.GsonFactory
import com.google.api.services.drive.Drive
import com.google.api.services.drive.DriveScopes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import tj.rohid.phonebackup.data.BackupFile
import tj.rohid.phonebackup.data.StorageInfo
import java.io.BufferedInputStream
import java.io.InputStream
import java.io.OutputStream
import com.google.api.services.drive.model.File as DriveFile

/**
 * All Google Drive API v3 calls of the app. Every public function is a
 * suspend function that runs on [Dispatchers.IO].
 *
 * Uses the `drive.file` scope: the app can only see the files it created,
 * which is exactly the "PhoneBackup" folder and its contents.
 */
class DriveServiceHelper private constructor(
    private val drive: Drive,
    private val credential: GoogleAccountCredential
) {

    companion object {
        const val FOLDER_NAME = "PhoneBackup"
        private const val FOLDER_MIME = "application/vnd.google-apps.folder"
        private const val FILE_FIELDS = "id,name,mimeType,size,modifiedTime,thumbnailLink"
        private const val CHUNK = MediaHttpUploader.MINIMUM_CHUNK_SIZE * 8 // 2 MB

        fun create(context: Context, account: Account): DriveServiceHelper {
            val credential = GoogleAccountCredential
                .usingOAuth2(context.applicationContext, listOf(DriveScopes.DRIVE_FILE))
            credential.setSelectedAccount(account)
            val initializer = HttpRequestInitializer { request ->
                credential.initialize(request)
                request.setConnectTimeout(60_000)
                request.setReadTimeout(120_000)
            }
            val drive = Drive.Builder(NetHttpTransport(), GsonFactory.getDefaultInstance(), initializer)
                .setApplicationName("PhoneBackup")
                .build()
            return DriveServiceHelper(drive, credential)
        }
    }

    @Volatile
    private var folderId: String? = null

    /** Finds (or creates) the "PhoneBackup" folder in the root of My Drive. */
    suspend fun getAppFolderId(): String = withContext(Dispatchers.IO) {
        folderId?.let { return@withContext it }
        val found = drive.files().list()
            .setQ("mimeType='$FOLDER_MIME' and name='$FOLDER_NAME' and 'root' in parents and trashed=false")
            .setSpaces("drive")
            .setFields("files(id,name)")
            .execute()
            .files
            ?.firstOrNull()
            ?.id
        val id = found ?: drive.files()
            .create(
                DriveFile()
                    .setName(FOLDER_NAME)
                    .setMimeType(FOLDER_MIME)
                    .setParents(listOf("root"))
            )
            .setFields("id")
            .execute()
            .id
        folderId = id
        id
    }

    /** Uploads a stream with resumable (chunked) upload and reports 0..100 progress. */
    suspend fun upload(
        input: InputStream,
        name: String,
        mime: String,
        length: Long,
        onProgress: (Int) -> Unit
    ): BackupFile = withContext(Dispatchers.IO) {
        val parent = getAppFolderId()
        val metadata = DriveFile().setName(name).setParents(listOf(parent))
        val content = InputStreamContent(mime, BufferedInputStream(input))
        if (length > 0) content.setLength(length)

        val request = drive.files().create(metadata, content).setFields(FILE_FIELDS)
        val uploader = request.mediaHttpUploader
        uploader.setDirectUploadEnabled(false)
        uploader.setChunkSize(CHUNK)
        uploader.setProgressListener { up ->
            when (up.uploadState) {
                MediaHttpUploader.UploadState.MEDIA_IN_PROGRESS ->
                    if (length > 0) {
                        onProgress((up.numBytesUploaded * 100 / length).toInt().coerceIn(0, 99))
                    }
                MediaHttpUploader.UploadState.MEDIA_COMPLETE -> onProgress(100)
                else -> Unit
            }
        }
        request.execute().toBackupFile()
    }

    /** Lists every file inside the app folder, newest first. */
    suspend fun listFiles(): List<BackupFile> = withContext(Dispatchers.IO) {
        val parent = getAppFolderId()
        val result = mutableListOf<BackupFile>()
        var pageToken: String? = null
        do {
            val page = drive.files().list()
                .setQ("'$parent' in parents and trashed=false and mimeType!='$FOLDER_MIME'")
                .setSpaces("drive")
                .setOrderBy("modifiedTime desc")
                .setPageSize(200)
                .setFields("nextPageToken, files($FILE_FIELDS)")
                .setPageToken(pageToken)
                .execute()
            page.files?.forEach { result += it.toBackupFile() }
            pageToken = page.nextPageToken
        } while (pageToken != null)
        result
    }

    /** Downloads a file's bytes into [out] and reports 0..100 progress. */
    suspend fun download(
        fileId: String,
        size: Long,
        out: OutputStream,
        onProgress: (Int) -> Unit
    ) = withContext(Dispatchers.IO) {
        val request = drive.files().get(fileId)
        val downloader = request.mediaHttpDownloader
        downloader.setDirectDownloadEnabled(false)
        downloader.setChunkSize(4 * 1024 * 1024)
        downloader.setProgressListener { d ->
            when (d.downloadState) {
                MediaHttpDownloader.DownloadState.MEDIA_IN_PROGRESS ->
                    if (size > 0) {
                        onProgress((d.numBytesDownloaded * 100 / size).toInt().coerceIn(0, 99))
                    }
                MediaHttpDownloader.DownloadState.MEDIA_COMPLETE -> onProgress(100)
                else -> Unit
            }
        }
        request.executeMediaAndDownloadTo(out)
    }

    /** Permanently deletes a file from Drive. */
    suspend fun delete(fileId: String) = withContext(Dispatchers.IO) {
        drive.files().delete(fileId).execute()
        Unit
    }

    /** Account quota (usually 15 GB on free accounts) plus this app's share. */
    suspend fun storageInfo(files: List<BackupFile>): StorageInfo = withContext(Dispatchers.IO) {
        val quota = drive.about().get().setFields("storageQuota").execute().storageQuota
        StorageInfo(
            limit = quota?.limit,
            usage = quota?.usage ?: 0L,
            appUsage = files.sumOf { it.size.coerceAtLeast(0L) },
            appCount = files.size
        )
    }

    /** OAuth access token, used to load Drive thumbnails through Glide. */
    suspend fun accessToken(): String? = withContext(Dispatchers.IO) {
        runCatching { credential.token }.getOrNull()
    }

    private fun DriveFile.toBackupFile() = BackupFile(
        id = id,
        name = name ?: "(беном)",
        mimeType = mimeType ?: "application/octet-stream",
        size = getSize() ?: -1L,
        modifiedTime = modifiedTime?.value ?: System.currentTimeMillis(),
        thumbnailLink = thumbnailLink
    )
}
