package io.dailyos.app

import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.content.FileProvider
import com.getcapacitor.*
import com.getcapacitor.annotation.CapacitorPlugin
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

@CapacitorPlugin(name = "ApkUpdater")
class AndroidUpdateBridge : Plugin() {
    @PluginMethod
    fun checkAndroidApkUpdate(call: PluginCall) {
        val prefs = DailyOSStore.prefs(context)
        val base = (call.getString("baseUrl") ?: prefs.getString("base_url", null) ?: "").trimEnd('/')
        if (base.isBlank()) { call.reject("API base URL is required"); return }
        Thread {
            try {
                val request = Request.Builder().url("$base/api/v1/releases/latest?platform=android").build()
                OkHttpClient().newCall(request).execute().use { response ->
                    if (response.code == 404) {
                        call.resolve(JSObject().put("available", false))
                        return@Thread
                    }
                    if (!response.isSuccessful) throw IllegalStateException("Update check failed (${response.code})")
                    val value = JSONObject(response.body?.string() ?: "{}")
                    val installed = context.packageManager.getPackageInfo(context.packageName, 0)
                    @Suppress("DEPRECATION")
                    val currentCode = if (Build.VERSION.SDK_INT >= 28) installed.longVersionCode else installed.versionCode.toLong()
                    val version = value.optString("version", value.optString("version_name", ""))
                    val versionCode = value.optLong("version_code", -1)
                    if (version.isBlank() || versionCode < 0) throw IllegalStateException("Release metadata is missing a version")
                    if (versionCode <= currentCode) {
                        call.resolve(JSObject().put("available", false))
                        return@Thread
                    }
                    val apkUrl = value.optString("apk_url", value.optString("download_url"))
                    val expected = value.optString("sha256").lowercase()
                    if (apkUrl.isBlank() || expected.length != 64) throw IllegalStateException("Release metadata must include apk_url and SHA-256")
                    val download = Request.Builder().url(if (apkUrl.startsWith("http")) apkUrl else "$base/${apkUrl.trimStart('/')}").build()
                    OkHttpClient().newCall(download).execute().use { apk ->
                        if (!apk.isSuccessful) throw IllegalStateException("APK download failed (${apk.code})")
                        val directory = File(context.cacheDir, "updates").apply { mkdirs() }
                        val file = File(directory, "dailyos-update.apk")
                        val temporary = File(directory, "dailyos-update.apk.tmp")
                        try {
                            temporary.delete()
                            apk.body?.byteStream()?.use { input -> temporary.outputStream().use { output -> input.copyTo(output) } } ?: throw IllegalStateException("Empty APK response")
                            val hasher = MessageDigest.getInstance("SHA-256")
                            temporary.inputStream().use { input ->
                                val buffer = ByteArray(8192)
                                while (true) {
                                    val count = input.read(buffer)
                                    if (count < 0) break
                                    hasher.update(buffer, 0, count)
                                }
                            }
                            val digest = hasher.digest().joinToString("") { "%02x".format(it) }
                            if (digest != expected) throw SecurityException("APK SHA-256 verification failed")
                            if (!hasMatchingSigningCertificate(temporary)) {
                                throw SecurityException("APK signing certificate does not match the installed app")
                            }
                            if (file.exists() && !file.delete()) throw IllegalStateException("Could not replace previous APK update")
                            if (!temporary.renameTo(file)) throw IllegalStateException("Could not finalize APK download")
                            val uri: Uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
                            val install = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            context.startActivity(install)
                        } finally {
                            temporary.delete()
                        }
                    }
                    call.resolve(JSObject().put("available", true).put("version", version))
                }
            } catch (error: Exception) { call.reject(error.message ?: "APK update failed", error) }
        }.start()
    }

    @Suppress("DEPRECATION")
    private fun hasMatchingSigningCertificate(apk: File): Boolean {
        val packageManager = context.packageManager
        val installedFlags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val archiveFlags = installedFlags
        val installed = packageManager.getPackageInfo(context.packageName, installedFlags)
        val archive = packageManager.getPackageArchiveInfo(apk.absolutePath, archiveFlags)
            ?: throw SecurityException("Downloaded APK is not a valid package")
        if (archive.packageName != context.packageName) return false
        fun currentCertDigests(info: PackageInfo): Set<String> {
            val signatures = if (Build.VERSION.SDK_INT >= 28) {
                val signing = info.signingInfo ?: return emptySet()
                signing.apkContentsSigners
            } else {
                info.signatures ?: return emptySet()
            }
            return signatures.map { signature ->
                MessageDigest.getInstance("SHA-256").digest(signature.toByteArray())
                    .joinToString("") { byte -> "%02x".format(byte) }
            }.toSet()
        }
        val installedCerts = currentCertDigests(installed)
        val downloadedCerts = currentCertDigests(archive)
        return installedCerts.isNotEmpty() && downloadedCerts.isNotEmpty() && installedCerts == downloadedCerts
    }

}
