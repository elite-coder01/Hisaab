package com.hisaab.app.data

import androidx.room.withTransaction
import kotlinx.coroutines.flow.Flow
import java.math.BigDecimal
import java.math.RoundingMode

class HisaabRepository(private val db:HisaabDatabase) {
 val parties:Flow<List<PartyEntity>> = db.parties().observeAll()
 val products:Flow<List<ProductEntity>> = db.products().observeAll()
 val transactions:Flow<List<TransactionEntity>> = db.transactions().observeAll()

 suspend fun saveParty(id:Long?,name:String,phone:String,address:String,gstin:String,opening:Long,balanceType:String){
  require(name.isNotBlank()){"Party name is required"}
  require(opening>=0){"Opening balance cannot be negative"}
  if(id==null) db.parties().insert(PartyEntity(name=name.trim(),phone=phone.trim(),address=address.trim(),gstin=gstin.trim().uppercase(),openingBalancePaise=opening,balanceType=balanceType))
  else db.parties().update(id,name.trim(),phone.trim(),address.trim(),gstin.trim().uppercase(),opening,balanceType)
 }
 suspend fun deleteParty(id:Long){require(db.parties().linkedTransactions(id)==0){"Party has linked transactions and cannot be deleted"};db.parties().delete(id)}
 suspend fun saveProduct(id:Long?,name:String,sku:String,unit:String,sale:Long,purchase:Long,stock:Long,low:Long){
  require(name.isNotBlank()){"Product name is required"}
  require(sale>=0 && purchase>=0 && stock>=0 && low>=0){"Values cannot be negative"}
  if(id==null) db.products().insert(ProductEntity(name=name.trim(),sku=sku.trim().uppercase(),unit=unit, salePricePaise=sale,purchasePricePaise=purchase,stockMilli=stock,lowStockMilli=low))
  else db.products().update(id,name.trim(),sku.trim().uppercase(),unit,sale,purchase,stock,low)
 }
 suspend fun deleteProduct(id:Long){require(db.products().linkedTransactions(id)==0){"Product has linked transactions and cannot be deleted"};db.products().delete(id)}

 suspend fun addTransaction(type:String,partyId:Long?,productId:Long?,quantityMilli:Long,unitPricePaise:Long,amountPaise:Long,paidPaise:Long,dateMillis:Long,note:String){
  require(type in setOf("SALE","PURCHASE","EXPENSE","PAYMENT_IN","PAYMENT_OUT")){"Unsupported transaction type"}
  require(amountPaise>0){"Amount must be greater than zero"}
  require(paidPaise in 0..amountPaise){"Paid amount is invalid"}
  require(quantityMilli>=0 && unitPricePaise>=0){"Quantity and rate cannot be negative"}
  if(type in setOf("SALE","PURCHASE","PAYMENT_IN","PAYMENT_OUT")) require(partyId!=null){"Select a party"}
  db.withTransaction {
   val product=productId?.let{db.products().get(it)}
   if(productId!=null && product==null) error("Selected product was not found")
   if(productId!=null && type !in setOf("SALE","PURCHASE")) error("Product is only allowed for sales and purchases")
   if(product!=null && quantityMilli<=0) error("Enter a valid product quantity")
   if(product!=null && type=="SALE" && product.stockMilli<quantityMilli) error("Insufficient stock. Available: ${formatQuantity(product.stockMilli)} ${product.unit}")
   val party=partyId?.let{db.parties().get(it)}
   val count=System.currentTimeMillis().toString().takeLast(6)
   val prefix=when(type){"SALE"->"S";"PURCHASE"->"P";"EXPENSE"->"E";"PAYMENT_IN"->"RC";else->"PY"}
   val tx=TransactionEntity(type=type,invoiceNo="$prefix-$count",partyId=partyId,partyNameSnapshot=party?.name.orEmpty(),productId=productId,productNameSnapshot=product?.name.orEmpty(),quantityMilli=quantityMilli,unitPricePaise=unitPricePaise,amountPaise=amountPaise,paidPaise=paidPaise,dateMillis=dateMillis,note=note.trim())
   db.transactions().insert(tx)
   if(product!=null){val delta=if(type=="PURCHASE")quantityMilli else -quantityMilli;db.products().adjustStock(product.id,delta)}
  }
 }
 suspend fun cancelTransaction(id:Long){
  db.withTransaction {
   val tx=db.transactions().get(id)?:return@withTransaction
   if(tx.isCancelled)return@withTransaction
   tx.productId?.let { pid ->
    val delta=when(tx.type){"PURCHASE"->-tx.quantityMilli;"SALE"->tx.quantityMilli;else->0L}
    if(delta!=0L) db.products().adjustStock(pid,delta)
   }
   db.transactions().cancel(id)
  }
 }
 suspend fun ledgerBalance(partyId:Long)=db.transactions().ledgerBalance(partyId)
}

fun parseMoneyPaise(value:String):Long {
 val clean=value.trim().replace(",","")
 if(clean.isEmpty())return 0
 return BigDecimal(clean).setScale(2,RoundingMode.HALF_UP).movePointRight(2).longValueExact()
}
fun parseQuantityMilli(value:String):Long {
 if(value.isBlank())return 0
 return BigDecimal(value.trim()).setScale(3,RoundingMode.HALF_UP).movePointRight(3).longValueExact()
}
fun formatMoney(paise:Long):String {
 val rupees=BigDecimal.valueOf(paise).movePointLeft(2).setScale(2,RoundingMode.HALF_UP)
 return "₹"+java.text.DecimalFormat("#,##,##0.00").format(rupees)
}
fun formatQuantity(milli:Long):String=BigDecimal.valueOf(milli,3).stripTrailingZeros().toPlainString()
