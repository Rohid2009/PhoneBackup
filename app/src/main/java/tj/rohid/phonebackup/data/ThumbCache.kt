package tj.rohid.phonebackup.data

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import com.bumptech.glide.Glide
import java.io.File
import java.io.FileOutputStream

/**
 * Keeps a small local JPEG preview of every photo/video uploaded from this phone,
 * so the list shows thumbnails instantly even before Drive generates its own.
 */
object ThumbCache {

    fun file(context: Context, driveId: String): File {
        val dir = File(context.filesDir, "thumbs")
        if (!dir.exists()) dir.mkdirs()
        return File(dir, "$driveId.jpg")
    }

    /** Must be called off the main thread. */
    fun save(context: Context, source: Uri, driveId: String) {
        runCatching {
            val bitmap = Glide.with(context.applicationContext)
                .asBitmap()
                .load(source)
                .centerCrop()
                .submit(256, 256)
                .get()
            FileOutputStream(file(context, driveId)).use {
                bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it)
            }
        }
    }

    fun delete(context: Context, driveId: String) {
        runCatching { file(context, driveId).delete() }
    }
}
