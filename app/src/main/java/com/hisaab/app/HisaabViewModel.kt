package com.hisaab.app

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.hisaab.app.data.*
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

class HisaabViewModel(app:Application):AndroidViewModel(app){
 private val repo=HisaabRepository(HisaabDatabase.get(app))
 val parties=repo.parties.stateIn(viewModelScope,SharingStarted.WhileSubscribed(5000),emptyList())
 val products=repo.products.stateIn(viewModelScope,SharingStarted.WhileSubscribed(5000),emptyList())
 val transactions=repo.transactions.stateIn(viewModelScope,SharingStarted.WhileSubscribed(5000),emptyList())
 var messageCallback:((String)->Unit)?=null
 fun saveParty(id:Long?,name:String,phone:String,address:String,gstin:String,opening:Long,balanceType:String)=runTask{repo.saveParty(id,name,phone,address,gstin,opening,balanceType);"Party saved"}
 fun deleteParty(id:Long)=runTask{repo.deleteParty(id);"Party deleted"}
 fun saveProduct(id:Long?,name:String,sku:String,unit:String,sale:Long,purchase:Long,stock:Long,low:Long)=runTask{repo.saveProduct(id,name,sku,unit,sale,purchase,stock,low);"Product saved"}
 fun deleteProduct(id:Long)=runTask{repo.deleteProduct(id);"Product deleted"}
 fun addTransaction(type:String,partyId:Long?,productId:Long?,quantity:Long,rate:Long,amount:Long,paid:Long,date:Long,note:String)=runTask{repo.addTransaction(type,partyId,productId,quantity,rate,amount,paid,date,note);"Transaction saved"}
 fun cancelTransaction(id:Long)=runTask{repo.cancelTransaction(id);"Transaction cancelled and stock reversed"}
 private fun runTask(block:suspend()->String){viewModelScope.launch{try{messageCallback?.invoke(block())}catch(e:Exception){messageCallback?.invoke(e.message?: "Something went wrong")}}}
}
