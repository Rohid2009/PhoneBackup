package tj.rohid.phonebackup.data

import android.content.ContentValues
import android.content.Context
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.annotation.RequiresApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.OutputStream

/**
 * Writes a restored file back into the phone's public storage:
 * photos -> Pictures/PhoneBackup, videos -> Movies/PhoneBackup,
 * music -> Music/PhoneBackup, everything else -> Download/PhoneBackup.
 */
object MediaSaver {

    private const val SUB_DIR = "PhoneBackup"

    /** @return human readable folder where the file was saved. */
    suspend fun save(
        context: Context,
        name: String,
        mime: String,
        writer: suspend (OutputStream) -> Unit
    ): String = withContext(Dispatchers.IO) {
        val dir = when {
            mime.startsWith("image/") -> Environment.DIRECTORY_PICTURES
            mime.startsWith("video/") -> Environment.DIRECTORY_MOVIES
            mime.startsWith("audio/") -> Environment.DIRECTORY_MUSIC
            else -> Environment.DIRECTORY_DOWNLOADS
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            saveScoped(context, name, mime, dir, writer)
        } else {
            saveLegacy(context, name, mime, dir, writer)
        }
        "$dir/$SUB_DIR"
    }

    @RequiresApi(Build.VERSION_CODES.Q)
    private suspend fun saveScoped(
        context: Context,
        name: String,
        mime: String,
        dir: String,
        writer: suspend (OutputStream) -> Unit
    ) {
        val volume = MediaStore.VOLUME_EXTERNAL_PRIMARY
        val collection: Uri = when (dir) {
            Environment.DIRECTORY_PICTURES -> MediaStore.Images.Media.getContentUri(volume)
            Environment.DIRECTORY_MOVIES -> MediaStore.Video.Media.getContentUri(volume)
            Environment.DIRECTORY_MUSIC -> MediaStore.Audio.Media.getContentUri(volume)
            else -> MediaStore.Downloads.getContentUri(volume)
        }
        val resolver = context.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, mime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, "$dir/$SUB_DIR")
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = resolver.insert(collection, values)
            ?: throw IOException("Дар хотираи телефон ҷой сохта нашуд")
        try {
            val out = resolver.openOutputStream(uri)
                ?: throw IOException("Файл барои навиштан кушода нашуд")
            out.use { writer(it) }
            val done = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
            resolver.update(uri, done, null, null)
        } catch (e: Exception) {
            runCatching { resolver.delete(uri, null, null) }
            throw e
        }
    }

    @Suppress("DEPRECATION")
    private suspend fun saveLegacy(
        context: Context,
        name: String,
        mime: String,
        dir: String,
        writer: suspend (OutputStream) -> Unit
    ) {
        val folder = File(Environment.getExternalStoragePublicDirectory(dir), SUB_DIR)
        if (!folder.exists() && !folder.mkdirs()) {
            throw IOException("Папкаи ${folder.absolutePath} сохта нашуд")
        }
        val target = uniqueFile(folder, name)
        try {
            FileOutputStream(target).use { writer(it) }
        } catch (e: Exception) {
            target.delete()
            throw e
        }
        MediaScannerConnection.scanFile(context, arrayOf(target.absolutePath), arrayOf(mime), null)
    }

    private fun uniqueFile(folder: File, name: String): File {
        var candidate = File(folder, name)
        if (!candidate.exists()) return candidate
        val base = name.substringBeforeLast('.', name)
        val ext = name.substringAfterLast('.', "")
        var i = 1
        while (candidate.exists()) {
            val newName = if (ext.isEmpty()) "$base ($i)" else "$base ($i).$ext"
            candidate = File(folder, newName)
            i++
        }
        return candidate
    }
}
