
package com.restrobomb.chotu.update

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

object UpdateInstaller {

    private const val EXPECTED_PACKAGE = "com.restrobomb.chotu"
    private const val MAX_APK_SIZE = 150L * 1024L * 1024L

    data class DownloadResult(
        val file: File,
        val versionName: String
    )

    suspend fun download(
        activity: Activity,
        downloadUrl: String,
        expectedVersion: String,
        onProgress: (Int) -> Unit
    ): DownloadResult = withContext(Dispatchers.IO) {

        require(
            downloadUrl.startsWith("https://", ignoreCase = true) ||
            downloadUrl.startsWith("http://", ignoreCase = true)
        ) { "Invalid download URL" }

        val connection = URL(downloadUrl)
            .openConnection() as HttpURLConnection

        connection.connectTimeout = 15000
        connection.readTimeout = 30000
        connection.requestMethod = "GET"
        connection.instanceFollowRedirects = true

        try {
            connection.connect()

            check(connection.responseCode == HttpURLConnection.HTTP_OK) {
                "Download failed: HTTP ${connection.responseCode}"
            }

            check(
                connection.url.protocol == "https" ||
                connection.url.protocol == "http"
            ) { "Invalid download redirect" }

            val contentLength = connection.contentLengthLong

            if (contentLength > MAX_APK_SIZE) {
                error("APK exceeds the 150 MB limit")
            }

            val updateDirectory = File(
                activity.cacheDir,
                "updates"
            )

            check(updateDirectory.exists() || updateDirectory.mkdirs()) {
                "Cannot create update directory"
            }

            val apkFile = File.createTempFile(
                "chotu-update-",
                ".apk",
                updateDirectory
            )

            try {
                var downloaded = 0L

                connection.inputStream.use { input ->
                    FileOutputStream(apkFile).use { output ->

                        val buffer = ByteArray(16 * 1024)

                        while (true) {
                            val count = input.read(buffer)
                            if (count == -1) break

                            downloaded += count

                            check(downloaded <= MAX_APK_SIZE) {
                                "APK exceeds the 150 MB limit"
                            }

                            output.write(buffer, 0, count)

                            if (contentLength > 0) {
                                val progress =
                                    (downloaded * 100 / contentLength)
                                        .toInt()
                                        .coerceIn(0, 100)

                                onProgress(progress)
                            }
                        }
                    }
                }

                check(apkFile.length() > 0L) {
                    "Downloaded APK is empty"
                }

                if (contentLength >= 0) {
                    check(apkFile.length() == contentLength) {
                        "APK download was incomplete"
                    }
                }

                DownloadResult(apkFile, expectedVersion)

            } catch (e: Exception) {
                apkFile.delete()
                throw e
            }

        } finally {
            connection.disconnect()
        }
    }

    fun validateApk(
        activity: Activity,
        apkFile: File,
        expectedVersion: String
    ): Boolean {

        if (!apkFile.exists() || apkFile.length() == 0L) {
            return false
        }

        val packageInfo = try {
            if (Build.VERSION.SDK_INT >= 33) {
                activity.packageManager.getPackageArchiveInfo(
                    apkFile.absolutePath,
                    PackageManager.PackageInfoFlags.of(0)
                )
            } else {
                @Suppress("DEPRECATION")
                activity.packageManager.getPackageArchiveInfo(
                    apkFile.absolutePath,
                    0
                )
            }
        } catch (_: Exception) {
            null
        } ?: return false

        return packageInfo.packageName == EXPECTED_PACKAGE &&
            packageInfo.versionName == expectedVersion
    }

    fun hasInstallPermission(activity: Activity): Boolean {
        return Build.VERSION.SDK_INT < 26 ||
            activity.packageManager.canRequestPackageInstalls()
    }

    fun requestInstallPermission(activity: Activity) {
        if (Build.VERSION.SDK_INT >= 26) {
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${activity.packageName}")
            )

            activity.startActivity(intent)
        }
    }

    fun install(
        activity: Activity,
        apkFile: File
    ): Boolean {

        if (!apkFile.exists()) return false

        if (!hasInstallPermission(activity)) {
            requestInstallPermission(activity)
            return false
        }

        return try {
            val apkUri = FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                apkFile
            )

            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(
                    apkUri,
                    "application/vnd.android.package-archive"
                )
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }

            activity.startActivity(intent)
            true

        } catch (e: Exception) {
            android.util.Log.e(
                "ChotuUpdate",
                "Installer launch failed",
                e
            )
            false
        }
    }
}
