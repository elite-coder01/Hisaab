package com.hisaab.app.data

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(tableName = "parties", indices = [Index("name")])
data class PartyEntity(
 @PrimaryKey(autoGenerate=true) val id:Long=0,
 val name:String,
 val phone:String="",
 val address:String="",
 val gstin:String="",
 val openingBalancePaise:Long=0,
 val balanceType:String="RECEIVABLE",
 val createdAt:Long=System.currentTimeMillis()
)

@Entity(tableName = "products", indices = [Index("name"),Index("sku",unique=true)])
data class ProductEntity(
 @PrimaryKey(autoGenerate=true) val id:Long=0,
 val name:String,
 val sku:String="",
 val unit:String="PCS",
 val salePricePaise:Long=0,
 val purchasePricePaise:Long=0,
 val stockMilli:Long=0,
 val lowStockMilli:Long=0,
 val createdAt:Long=System.currentTimeMillis()
)

@Entity(tableName = "transactions", indices = [Index("dateMillis"),Index("type"),Index("partyId")])
data class TransactionEntity(
 @PrimaryKey(autoGenerate=true) val id:Long=0,
 val type:String,
 val invoiceNo:String,
 val partyId:Long?=null,
 val partyNameSnapshot:String="",
 val productId:Long?=null,
 val productNameSnapshot:String="",
 val quantityMilli:Long=0,
 val unitPricePaise:Long=0,
 val amountPaise:Long,
 val paidPaise:Long=0,
 val dateMillis:Long=System.currentTimeMillis(),
 val note:String="",
 val isCancelled:Boolean=false
) {
 val duePaise:Long get()=(amountPaise-paidPaise).coerceAtLeast(0)
}
