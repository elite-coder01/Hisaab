package com.hisaab.app

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters

class UpdateWorker(context:Context,params:WorkerParameters):CoroutineWorker(context,params){
 override suspend fun doWork():Result {
  if(!AppUpdater.isAutoUpdateEnabled(applicationContext))return Result.success()
  val message=AppUpdater.checkAndDownload(applicationContext)
  return if(message.startsWith("Update check failed"))Result.retry() else Result.success()
 }
}
