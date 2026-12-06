package tj.rohid.phonebackup.data

/**
 * A file stored in the app's "PhoneBackup" folder on the user's Google Drive.
 */
data class BackupFile(
    val id: String,
    val name: String,
    val mimeType: String,
    val size: Long,
    val modifiedTime: Long,
    val thumbnailLink: String?
) {
    val isImage: Boolean get() = mimeType.startsWith("image/")
    val isVideo: Boolean get() = mimeType.startsWith("video/")
    val isAudio: Boolean get() = mimeType.startsWith("audio/")
    val isApk: Boolean
        get() = mimeType == "application/vnd.android.package-archive" ||
            name.endsWith(".apk", ignoreCase = true)
    val isDocument: Boolean
        get() = mimeType == "application/pdf" ||
            mimeType.startsWith("text/") ||
            mimeType.contains("word") ||
            mimeType.contains("excel") ||
            mimeType.contains("spreadsheet") ||
            mimeType.contains("presentation") ||
            mimeType.contains("powerpoint") ||
            mimeType.contains("opendocument")
}

/**
 * Google Drive storage quota plus what this app's folder occupies.
 * [limit] is null when the account has unlimited storage.
 */
data class StorageInfo(
    val limit: Long?,
    val usage: Long,
    val appUsage: Long,
    val appCount: Int
)
