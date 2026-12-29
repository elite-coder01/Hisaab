package com.hisaab.app.data

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(entities=[PartyEntity::class,ProductEntity::class,TransactionEntity::class],version=1,exportSchema=true)
abstract class HisaabDatabase:RoomDatabase(){
 abstract fun parties():PartyDao
 abstract fun products():ProductDao
 abstract fun transactions():TransactionDao
 companion object {
  @Volatile private var INSTANCE:HisaabDatabase?=null
  fun get(context:Context):HisaabDatabase=INSTANCE?: synchronized(this){INSTANCE?:Room.databaseBuilder(context.applicationContext,HisaabDatabase::class.java,"hisaab-local.db").build().also{INSTANCE=it}}
 }
}
