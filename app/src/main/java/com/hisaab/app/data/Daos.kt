package com.hisaab.app.data

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.Query
import androidx.room.Transaction
import kotlinx.coroutines.flow.Flow

@Dao interface PartyDao {
 @Query("SELECT * FROM parties ORDER BY name COLLATE NOCASE") fun observeAll():Flow<List<PartyEntity>>
 @Query("SELECT * FROM parties WHERE id=:id") suspend fun get(id:Long):PartyEntity?
 @Insert suspend fun insert(party:PartyEntity):Long
 @Query("UPDATE parties SET name=:name,phone=:phone,address=:address,gstin=:gstin,openingBalancePaise=:opening,balanceType=:balanceType WHERE id=:id")
 suspend fun update(id:Long,name:String,phone:String,address:String,gstin:String,opening:Long,balanceType:String)
 @Query("SELECT COUNT(*) FROM transactions WHERE partyId=:id AND isCancelled=0") suspend fun linkedTransactions(id:Long):Int
 @Query("DELETE FROM parties WHERE id=:id") suspend fun delete(id:Long)
}
@Dao interface ProductDao {
 @Query("SELECT * FROM products ORDER BY name COLLATE NOCASE") fun observeAll():Flow<List<ProductEntity>>
 @Query("SELECT * FROM products WHERE id=:id") suspend fun get(id:Long):ProductEntity?
 @Insert suspend fun insert(product:ProductEntity):Long
 @Query("UPDATE products SET name=:name,sku=:sku,unit=:unit,salePricePaise=:sale,purchasePricePaise=:purchase,stockMilli=:stock,lowStockMilli=:low WHERE id=:id")
 suspend fun update(id:Long,name:String,sku:String,unit:String,sale:Long,purchase:Long,stock:Long,low:Long)
 @Query("UPDATE products SET stockMilli=stockMilli+:delta WHERE id=:id") suspend fun adjustStock(id:Long,delta:Long)
 @Query("SELECT COUNT(*) FROM transactions WHERE productId=:id AND isCancelled=0") suspend fun linkedTransactions(id:Long):Int
 @Query("DELETE FROM products WHERE id=:id") suspend fun delete(id:Long)
}
@Dao interface TransactionDao {
 @Query("SELECT * FROM transactions WHERE isCancelled=0 ORDER BY dateMillis DESC,id DESC") fun observeAll():Flow<List<TransactionEntity>>
 @Query("SELECT * FROM transactions WHERE isCancelled=0 AND type=:type ORDER BY dateMillis DESC,id DESC") fun observeByType(type:String):Flow<List<TransactionEntity>>
 @Query("SELECT * FROM transactions WHERE id=:id") suspend fun get(id:Long):TransactionEntity?
 @Insert suspend fun insert(tx:TransactionEntity):Long
 @Query("UPDATE transactions SET isCancelled=1 WHERE id=:id") suspend fun cancel(id:Long)
 @Query("SELECT COALESCE(SUM(amountPaise),0) FROM transactions WHERE isCancelled=0 AND type=:type AND dateMillis BETWEEN :start AND :end") fun total(type:String,start:Long,end:Long):Flow<Long>
 @Query("SELECT COALESCE(SUM(amountPaise-paidPaise),0) FROM transactions WHERE isCancelled=0 AND partyId=:partyId AND type IN ('SALE','PURCHASE')") suspend fun dueForParty(partyId:Long):Long
 @Query("SELECT COALESCE(SUM(CASE WHEN type='SALE' THEN amountPaise WHEN type='PURCHASE' THEN -amountPaise WHEN type='PAYMENT_IN' THEN -amountPaise WHEN type='PAYMENT_OUT' THEN amountPaise ELSE 0 END),0) FROM transactions WHERE isCancelled=0 AND partyId=:partyId") suspend fun ledgerBalance(partyId:Long):Long
}
