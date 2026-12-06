package tj.rohid.phonebackup.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.view.Menu
import android.view.MenuItem
import android.view.WindowManager
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.annotation.RequiresApi
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import androidx.core.view.isVisible
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInAccount
import com.google.android.gms.auth.api.signin.GoogleSignInClient
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.google.android.gms.auth.api.signin.GoogleSignInStatusCodes
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.Scope
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.snackbar.Snackbar
import com.google.api.services.drive.DriveScopes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import tj.rohid.phonebackup.R
import tj.rohid.phonebackup.data.BackupFile
import tj.rohid.phonebackup.data.FileUtils
import tj.rohid.phonebackup.data.StorageInfo
import tj.rohid.phonebackup.databinding.ActivityMainBinding

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private val vm: MainViewModel by viewModels()
    private lateinit var signInClient: GoogleSignInClient
    private lateinit var adapter: BackupAdapter
    private val driveScope = Scope(DriveScopes.DRIVE_FILE)

    private var pendingRestore: BackupFile? = null
    private var pendingShared: List<Uri> = emptyList()

    // ---- Activity result launchers ----

    private val signInLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            try {
                val account = GoogleSignIn.getSignedInAccountFromIntent(result.data)
                    .getResult(ApiException::class.java)
                onAccountReady(account)
            } catch (e: ApiException) {
                showSignedOut()
                val msg = when (e.statusCode) {
                    GoogleSignInStatusCodes.SIGN_IN_CANCELLED -> "Воридшавӣ бекор карда шуд"
                    CommonStatusCodes.NETWORK_ERROR -> "Интернет пайваст нест"
                    CommonStatusCodes.DEVELOPER_ERROR ->
                        "Хатои танзимот (код 10): OAuth client-и Android дар Google Cloud " +
                            "бо ҳамин package ва SHA-1 сабт нашудааст"
                    else -> "Воридшавӣ нашуд (код ${e.statusCode})"
                }
                showMessage(msg)
            }
        }

    private val pickLauncher =
        registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            if (uris.isNotEmpty()) vm.uploadFiles(uris)
        }

    private val authLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            if (result.resultCode == RESULT_OK) vm.refresh()
            else showMessage("Барои кор иҷозати Google Drive лозим аст")
        }

    private val deleteRequestLauncher =
        registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
            if (result.resultCode == RESULT_OK) showMessage("Файлҳои аслӣ аз телефон нест карда шуданд")
            else showMessage("Файлҳои аслӣ дар телефон монданд")
        }

    private val storagePermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val file = pendingRestore
            pendingRestore = null
            if (granted && file != null) vm.restore(file)
            else if (!granted) showMessage("Барои барқароркунӣ иҷозати хотира лозим аст")
        }

    // ---- Lifecycle ----

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        setSupportActionBar(binding.toolbar)

        val options = GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestEmail()
            .requestScopes(driveScope)
            .build()
        signInClient = GoogleSignIn.getClient(this, options)

        adapter = BackupAdapter(
            onClick = ::showFileDialog,
            onRestore = ::requestRestore,
            onDelete = ::confirmDeleteFromDrive
        )
        binding.recycler.layoutManager = LinearLayoutManager(this)
        binding.recycler.adapter = adapter
        binding.recycler.addOnScrollListener(object : RecyclerView.OnScrollListener() {
            override fun onScrolled(recyclerView: RecyclerView, dx: Int, dy: Int) {
                if (dy > 8) binding.fabUpload.shrink() else if (dy < -8) binding.fabUpload.extend()
            }
        })
        binding.swipeRefresh.setOnChildScrollUpCallback { _, _ -> binding.recycler.canScrollVertically(-1) }
        binding.swipeRefresh.setOnRefreshListener { vm.refresh() }

        binding.btnSignIn.setOnClickListener { signInLauncher.launch(signInClient.signInIntent) }
        binding.fabUpload.setOnClickListener { pickLauncher.launch(arrayOf("*/*")) }

        observeViewModel()

        val account = GoogleSignIn.getLastSignedInAccount(this)
        if (account != null && GoogleSignIn.hasPermissions(account, driveScope)) {
            onAccountReady(account)
        } else {
            showSignedOut()
        }

        if (savedInstanceState == null) handleShareIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleShareIntent(intent)
    }

    // ---- Menu ----

    override fun onCreateOptionsMenu(menu: Menu): Boolean {
        menuInflater.inflate(R.menu.menu_main, menu)
        return true
    }

    override fun onPrepareOptionsMenu(menu: Menu): Boolean {
        menu.findItem(R.id.action_refresh)?.isVisible = vm.isSignedIn
        menu.findItem(R.id.action_sign_out)?.isVisible = vm.isSignedIn
        return super.onPrepareOptionsMenu(menu)
    }

    override fun onOptionsItemSelected(item: MenuItem): Boolean = when (item.itemId) {
        R.id.action_refresh -> {
            vm.refresh(); true
        }
        R.id.action_sign_out -> {
            confirmSignOut(); true
        }
        else -> super.onOptionsItemSelected(item)
    }

    // ---- Sign-in state ----

    private fun onAccountReady(account: GoogleSignInAccount) {
        binding.signInContainer.isVisible = false
        binding.mainContainer.isVisible = true
        binding.fabUpload.isVisible = true
        supportActionBar?.subtitle = account.email
        vm.onSignedIn(account)
        invalidateOptionsMenu()
        if (pendingShared.isNotEmpty()) {
            val uris = pendingShared
            pendingShared = emptyList()
            vm.uploadFiles(uris)
        }
    }

    private fun showSignedOut() {
        binding.signInContainer.isVisible = true
        binding.mainContainer.isVisible = false
        binding.fabUpload.isVisible = false
        supportActionBar?.subtitle = null
        invalidateOptionsMenu()
    }

    private fun confirmSignOut() {
        MaterialAlertDialogBuilder(this)
            .setTitle("Баромадан аз аккаунт?")
            .setMessage("Файлҳои шумо дар Google Drive боқӣ мемонанд.")
            .setPositiveButton("Баромадан") { _, _ ->
                signInClient.signOut().addOnCompleteListener {
                    vm.onSignedOut()
                    showSignedOut()
                }
            }
            .setNegativeButton("Бекор", null)
            .show()
    }

    // ---- Observers ----

    private fun observeViewModel() {
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch {
                    vm.files.combine(vm.loaded) { list, loaded -> list to loaded }
                        .collect { (list, loaded) ->
                            adapter.submitList(list)
                            binding.emptyView.isVisible = loaded && list.isEmpty()
                            binding.filesHeader.text = if (list.isEmpty()) "Файлҳои захирашуда"
                            else "Файлҳои захирашуда (${list.size})"
                        }
                }
                launch { vm.storage.collect { renderStorage(it) } }
                launch { vm.loading.collect { binding.swipeRefresh.isRefreshing = it } }
                launch { vm.transfer.collect { renderTransfer(it) } }
                launch { vm.token.collect { adapter.setAuthToken(it) } }
                launch { vm.events.collect { handleEvent(it) } }
            }
        }
    }

    private fun renderStorage(info: StorageInfo?) {
        if (info == null) {
            binding.storageText.text = "Ҳисоб карда мешавад…"
            binding.storageProgress.setProgressCompat(0, false)
            binding.storageApp.text = ""
            binding.storageFree.text = ""
            return
        }
        val limit = info.limit
        if (limit != null && limit > 0) {
            binding.storageText.text =
                "${FileUtils.formatSize(info.usage)} аз ${FileUtils.formatSize(limit)} истифода шудааст"
            val permille = (info.usage * 1000 / limit).toInt().coerceIn(0, 1000)
            binding.storageProgress.max = 1000
            binding.storageProgress.setProgressCompat(permille, true)
            binding.storageFree.text = "Озод: ${FileUtils.formatSize((limit - info.usage).coerceAtLeast(0))}"
        } else {
            binding.storageText.text = "${FileUtils.formatSize(info.usage)} истифода шудааст (ҳаҷм номаҳдуд)"
            binding.storageProgress.setProgressCompat(0, false)
            binding.storageFree.text = ""
        }
        binding.storageApp.text =
            "PhoneBackup: ${info.appCount} файл • ${FileUtils.formatSize(info.appUsage)}"
    }

    private fun renderTransfer(t: MainViewModel.Transfer?) {
        binding.transferCard.isVisible = t != null
        binding.fabUpload.isEnabled = t == null
        if (t != null) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            binding.transferTitle.text = t.title
            binding.transferFile.text = t.fileName
            binding.transferPercent.text = "${t.percent}%"
            binding.transferProgress.setProgressCompat(t.percent, true)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    private fun handleEvent(event: MainViewModel.Event) {
        when (event) {
            is MainViewModel.Event.Message -> showMessage(event.text)
            is MainViewModel.Event.NeedAuth -> authLauncher.launch(event.intent)
            is MainViewModel.Event.AskDeleteOriginals -> askDeleteOriginals(event.uris)
        }
    }

    // ---- Files ----

    private fun showFileDialog(file: BackupFile) {
        val details = buildString {
            append("Андоза: ").append(FileUtils.formatSize(file.size)).append('\n')
            append("Сана: ").append(FileUtils.formatDate(file.modifiedTime)).append('\n')
            append("Намуд: ").append(file.mimeType)
        }
        MaterialAlertDialogBuilder(this)
            .setTitle(file.name)
            .setMessage(details)
            .setPositiveButton("Барқарор ба телефон") { _, _ -> requestRestore(file) }
            .setNegativeButton("Нест аз Drive") { _, _ -> confirmDeleteFromDrive(file) }
            .setNeutralButton("Бастан", null)
            .show()
    }

    private fun requestRestore(file: BackupFile) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            pendingRestore = file
            storagePermissionLauncher.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
            return
        }
        vm.restore(file)
    }

    private fun confirmDeleteFromDrive(file: BackupFile) {
        MaterialAlertDialogBuilder(this)
            .setTitle("Аз Google Drive нест кунем?")
            .setMessage("«${file.name}» аз Drive бебозгашт нест мешавад.")
            .setPositiveButton("Нест кардан") { _, _ -> vm.deleteFromDrive(file) }
            .setNegativeButton("Не", null)
            .show()
    }

    private fun askDeleteOriginals(uris: List<Uri>) {
        val what = if (uris.size == 1) "Файл" else "${uris.size} файл"
        MaterialAlertDialogBuilder(this)
            .setTitle("Боргузорӣ анҷом ёфт ✓")
            .setMessage(
                "$what ба Google Drive бехатар бор шуд.\n\n" +
                    "Нусхаи аслиро аз хотираи телефон нест кунем, то ҷой озод шавад?"
            )
            .setPositiveButton("Ҳа") { _, _ -> deleteOriginals(uris) }
            .setNegativeButton("Не", null)
            .setCancelable(false)
            .show()
    }

    private fun deleteOriginals(uris: List<Uri>) {
        lifecycleScope.launch {
            val failed = mutableListOf<Uri>()
            var deleted = 0
            withContext(Dispatchers.IO) {
                for (uri in uris) {
                    if (tryDelete(uri)) deleted++ else failed += uri
                }
            }
            if (failed.isNotEmpty() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val mediaUris = failed.mapNotNull { toMediaUri(it) }
                if (mediaUris.isNotEmpty()) {
                    try {
                        val pending = MediaStore.createDeleteRequest(contentResolver, mediaUris)
                        deleteRequestLauncher.launch(IntentSenderRequest.Builder(pending.intentSender).build())
                        return@launch
                    } catch (_: Exception) {
                    }
                }
            }
            when {
                failed.isEmpty() -> showMessage("Аз телефон нест шуд: $deleted файл")
                deleted == 0 -> showMessage("Файли аслиро нест кардан нашуд — онро дастӣ нест кунед")
                else -> showMessage("Нест шуд: $deleted, нашуд: ${failed.size}")
            }
        }
    }

    private fun tryDelete(uri: Uri): Boolean {
        try {
            if (DocumentsContract.isDocumentUri(this, uri) &&
                DocumentsContract.deleteDocument(contentResolver, uri)
            ) return true
        } catch (_: Exception) {
        }
        return try {
            contentResolver.delete(uri, null, null) > 0
        } catch (_: Exception) {
            false
        }
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private fun toMediaUri(uri: Uri): Uri? = try {
        if (uri.authority == MediaStore.AUTHORITY) uri else MediaStore.getMediaUri(this, uri)
    } catch (_: Exception) {
        null
    }

    // ---- "Share to PhoneBackup" from other apps ----

    private fun handleShareIntent(intent: Intent?) {
        intent ?: return
        val uris: List<Uri> = when (intent.action) {
            Intent.ACTION_SEND ->
                listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
            Intent.ACTION_SEND_MULTIPLE ->
                IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
                    ?.toList() ?: emptyList()
            else -> emptyList()
        }
        if (uris.isEmpty()) return
        if (vm.isSignedIn) vm.uploadFiles(uris)
        else {
            pendingShared = uris
            showMessage("Аввал бо аккаунти Google ворид шавед")
        }
    }

    private fun showMessage(text: String) {
        val bar = Snackbar.make(binding.root, text, Snackbar.LENGTH_LONG)
        if (binding.fabUpload.isVisible) bar.setAnchorView(binding.fabUpload)
        bar.show()
    }
}
