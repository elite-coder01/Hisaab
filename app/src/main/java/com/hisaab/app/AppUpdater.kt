package com.hisaab.app

import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Environment
import android.provider.Settings
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object AppUpdater {
 private const val PREFS="hisaab_updates"
 private const val KEY_AUTO="auto_enabled"
 private const val KEY_DOWNLOAD="download_id"
 private const val KEY_TAG="download_tag"
 private const val RELEASE_API="https://api.github.com/repos/elite-coder01/Hisaab/releases/latest"

 fun isAutoUpdateEnabled(context:Context)=context.getSharedPreferences(PREFS,Context.MODE_PRIVATE).getBoolean(KEY_AUTO,true)
 fun setAutoUpdateEnabled(context:Context,enabled:Boolean){context.getSharedPreferences(PREFS,Context.MODE_PRIVATE).edit().putBoolean(KEY_AUTO,enabled).apply()}
 suspend fun checkAndDownload(context:Context):String = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
  try {
   val conn=(URL(RELEASE_API).openConnection() as HttpURLConnection).apply{connectTimeout=12000;readTimeout=12000;setRequestProperty("Accept","application/vnd.github+json");setRequestProperty("User-Agent","HISAAB-Android")}
   val body=conn.inputStream.bufferedReader().use{it.readText()};conn.disconnect()
   val release=JSONObject(body);val tag=release.optString("tag_name").removePrefix("v")
   if(!isNewer(tag,BuildConfig.VERSION_NAME)) return@withContext "HISAAB is up to date (v${BuildConfig.VERSION_NAME})."
   val prefs=context.getSharedPreferences(PREFS,Context.MODE_PRIVATE)
   val oldTag=prefs.getString(KEY_TAG,"")
   val oldId=prefs.getLong(KEY_DOWNLOAD,-1L)
   if(oldTag==tag && oldId>0L){
    val dm=context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
    dm.query(DownloadManager.Query().setFilterById(oldId))?.use{if(it.moveToFirst()){val s=it.getInt(it.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));if(s==DownloadManager.STATUS_PENDING||s==DownloadManager.STATUS_RUNNING||s==DownloadManager.STATUS_PAUSED)return@withContext "Update v$tag is already downloading.";if(s==DownloadManager.STATUS_SUCCESSFUL)return@withContext "Update v$tag is downloaded and ready to install."}}
   }
   val assets=release.optJSONArray("assets") ?: return@withContext "New version found, but no APK is attached to the release."
   var apkUrl:String?=null
   for(i in 0 until assets.length()){val a=assets.getJSONObject(i);if(a.optString("name").endsWith(".apk",true)){apkUrl=a.optString("browser_download_url");break}}
   if(apkUrl.isNullOrBlank()) return@withContext "New version found, but the APK asset is missing."
   val dm=context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
   val request=DownloadManager.Request(Uri.parse(apkUrl)).setTitle("HISAAB update v$tag").setDescription("Downloading the latest HISAAB update").setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED).setDestinationInExternalFilesDir(context,Environment.DIRECTORY_DOWNLOADS,"hisaab-update-$tag.apk")
   val id=dm.enqueue(request);prefs.edit().putLong(KEY_DOWNLOAD,id).putString(KEY_TAG,tag).apply()
   "Update v$tag found. Download started; Android will ask before installing."
  } catch(e:Exception) { "Update check failed: ${e.message ?: "network error"}" }
 }
 fun installIfDownloaded(context:Context):String? {
  val id=context.getSharedPreferences(PREFS,Context.MODE_PRIVATE).getLong(KEY_DOWNLOAD,-1L);if(id<0)return null
  val dm=context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
  val c=dm.query(DownloadManager.Query().setFilterById(id)) ?: return "Update download not found."
  c.use { if(!it.moveToFirst())return "Update download not found.";val status=it.getInt(it.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));if(status!=DownloadManager.STATUS_SUCCESSFUL)return if(status==DownloadManager.STATUS_FAILED)"Update download failed. Check internet and try again." else "Update is still downloading."
   val uri=dm.getUriForDownloadedFile(id) ?: return "Downloaded APK could not be opened."
   if(android.os.Build.VERSION.SDK_INT>=26 && !context.packageManager.canRequestPackageInstalls()){
    val settings=Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);context.startActivity(settings);return "Allow HISAAB to install updates, then tap Install downloaded update again."
   }
   val install=Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
   context.startActivity(install);return "Android installation confirmation opened."
  }
 }
 private fun isNewer(remote:String,current:String):Boolean {
  val a=remote.split(".").map{it.toIntOrNull()?:0};val b=current.split(".").map{it.toIntOrNull()?:0}
  for(i in 0 until maxOf(a.size,b.size)){val x=a.getOrElse(i){0};val y=b.getOrElse(i){0};if(x!=y)return x>y};return false
 }
}
