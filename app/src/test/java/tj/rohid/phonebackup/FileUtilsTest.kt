package tj.rohid.phonebackup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import tj.rohid.phonebackup.data.BackupFile
import tj.rohid.phonebackup.data.FileUtils

class FileUtilsTest {

    @Test
    fun formatSize_variousSizes() {
        assertEquals("—", FileUtils.formatSize(-1))
        assertEquals("0 B", FileUtils.formatSize(0))
        assertEquals("512 B", FileUtils.formatSize(512))
        assertEquals("1.0 KB", FileUtils.formatSize(1024))
        assertEquals("1.5 MB", FileUtils.formatSize(1024L * 1024 + 512L * 1024))
        assertEquals("15.0 GB", FileUtils.formatSize(15L * 1024 * 1024 * 1024))
        assertEquals("250 MB", FileUtils.formatSize(250L * 1024 * 1024))
    }

    private fun file(name: String, mime: String) = BackupFile("id", name, mime, 10, 0, null)

    @Test
    fun backupFile_typeDetection() {
        assertTrue(file("a.jpg", "image/jpeg").isImage)
        assertTrue(file("a.mp4", "video/mp4").isVideo)
        assertTrue(file("a.mp3", "audio/mpeg").isAudio)
        assertTrue(file("app.apk", "application/vnd.android.package-archive").isApk)
        assertTrue(file("app.APK", "application/octet-stream").isApk)
        assertTrue(file("doc.pdf", "application/pdf").isDocument)
        assertTrue(file("x.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document").isDocument)
        assertFalse(file("x.bin", "application/octet-stream").isDocument)
        assertFalse(file("x.bin", "application/octet-stream").isImage)
    }
}
