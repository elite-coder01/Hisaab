package com.hisaab.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.work.*
import com.hisaab.app.data.*
import kotlinx.coroutines.launch
import java.util.concurrent.TimeUnit

private val Green=Color(0xFF16845B)
private val DeepGreen=Color(0xFF0B6244)
private val Mint=Color(0xFFE5F3EB)
private val Bg=Color(0xFFF4F7F4)
private val Ink=Color(0xFF202A24)
private val Muted=Color(0xFF77837B)

class MainActivity:ComponentActivity(){
 override fun onCreate(savedInstanceState:Bundle?){
  super.onCreate(savedInstanceState)
  WindowCompat.setDecorFitsSystemWindows(window,false)
  window.statusBarColor=Color.Transparent.toArgb()
  window.navigationBarColor=Color.Transparent.toArgb()
  WindowCompat.getInsetsController(window,window.decorView).isAppearanceLightStatusBars=true
  WindowCompat.getInsetsController(window,window.decorView).isAppearanceLightNavigationBars=true
  setContent { MaterialTheme(colorScheme=lightColorScheme(primary=Green,secondary=DeepGreen,background=Bg,surface=Color.White)){ HisaabApp() } }
 }
}

@Composable private fun HisaabApp(vm:HisaabViewModel=viewModel()){
 val parties by vm.parties.collectAsState()
 val products by vm.products.collectAsState()
 val transactions by vm.transactions.collectAsState()
 var page by remember { mutableStateOf("Home") }
 var dialog by remember { mutableStateOf<String?>(null) }
 var snackbar by remember { mutableStateOf("") }
 val snackState= remember { SnackbarHostState() }
 val context=androidx.compose.ui.platform.LocalContext.current
 var autoUpdate by remember { mutableStateOf(AppUpdater.isAutoUpdateEnabled(context)) }
 var updateStatus by remember { mutableStateOf("Automatic update checks are enabled.") }
 val scope= rememberCoroutineScope()
 LaunchedEffect(Unit){
  vm.messageCallback={snackbar=it}
  if(autoUpdate){
   WorkManager.getInstance(context).enqueueUniquePeriodicWork("hisaab-auto-update",ExistingPeriodicWorkPolicy.KEEP,PeriodicWorkRequestBuilder<UpdateWorker>(12,TimeUnit.HOURS).build())
   updateStatus=AppUpdater.checkAndDownload(context)
  }
  AppUpdater.installIfDownloaded(context)?.let{updateStatus=it}
 }
 LaunchedEffect(snackbar){if(snackbar.isNotBlank()){snackState.showSnackbar(snackbar);snackbar=""}}
 val tabs=listOf("Home","Sales","Purchase","Inventory","More")
 Scaffold(
  containerColor=Bg,
  snackbarHost={SnackbarHost(snackState)},
  bottomBar={NavigationBar(containerColor=Color.White,tonalElevation=4.dp){tabs.forEach{tab->
   NavigationBarItem(selected=page==tab,onClick={page=tab},icon={when(tab){"Home"->Icon(Icons.Rounded.Home,null);"Sales"->Icon(Icons.Rounded.ReceiptLong,null);"Purchase"->Icon(Icons.Rounded.ShoppingBag,null);"Inventory"->Icon(Icons.Rounded.Inventory2,null);else->Icon(Icons.Rounded.Menu,null)}},label={Text(tab,fontSize=10.sp)},colors=NavigationBarItemDefaults.colors(selectedIconColor=Green,indicatorColor=Mint,selectedTextColor=Green))
  }}}
 ){padding->
  Column(Modifier.fillMaxSize().padding(padding).padding(horizontal=18.dp)){
   Row(Modifier.fillMaxWidth().padding(top=12.dp,bottom=12.dp),verticalAlignment=Alignment.CenterVertically){
    Column(Modifier.weight(1f)){Text("HISAAB",fontSize=12.sp,letterSpacing=2.sp,fontWeight=FontWeight.ExtraBold,color=Green);Text(if(page=="Home")"Business overview" else page,fontSize=25.sp,fontWeight=FontWeight.Bold,color=Ink)}
    IconButton(onClick={page="Settings"}){Icon(Icons.Rounded.Settings,null,tint=Green)}
   }
   AnimatedContent(targetState=page,transitionSpec={fadeIn(tween(150)) togetherWith fadeOut(tween(100))},label="main-navigation"){screen->
    when(screen){
     "Home"->DashboardScreen(transactions,products,parties,{page=it},{dialog=it})
     "Sales"->TransactionScreen("SALE",transactions.filter{it.type=="SALE"},parties,products,{dialog="SALE"},{vm.cancelTransaction(it)})
     "Purchase"->TransactionScreen("PURCHASE",transactions.filter{it.type=="PURCHASE"},parties,products,{dialog="PURCHASE"},{vm.cancelTransaction(it)})
     "Inventory"->InventoryScreen(products,{dialog="PRODUCT"},{vm.deleteProduct(it)})
     "More"->MoreScreen({page=it})
     "Parties"->PartyScreen(parties,{dialog="PARTY"},{vm.deleteParty(it)})
     "Expenses"->TransactionScreen("EXPENSE",transactions.filter{it.type=="EXPENSE"},parties,products,{dialog="EXPENSE"},{vm.cancelTransaction(it)})
     "Payments"->PaymentScreen(transactions.filter{it.type=="PAYMENT_IN"||it.type=="PAYMENT_OUT"},{dialog=it},{vm.cancelTransaction(it)})
     "Reports"->ReportsScreen(transactions,products)
     "Profit & Loss"->ReportsScreen(transactions,products)
     "Accounting"->AccountingScreen(transactions,parties)
     "GST & Tax"->InfoScreen("GST & Tax","GSTIN, tax rates and invoice-level GST breakdown will be configured per business. Tax reports are not calculated until GST invoice fields are enabled.")
     "Backup & Restore"->InfoScreen("Backup & Restore","Local database backup and restore is the next data-safety module. Do not uninstall the app until an export/restore workflow is available.")
     "Settings"->SettingsScreen(autoUpdate,updateStatus,{enabled->
      autoUpdate=enabled;AppUpdater.setAutoUpdateEnabled(context,enabled)
      if(enabled){WorkManager.getInstance(context).enqueueUniquePeriodicWork("hisaab-auto-update",ExistingPeriodicWorkPolicy.UPDATE,PeriodicWorkRequestBuilder<UpdateWorker>(12,TimeUnit.HOURS).build());scope.launch{updateStatus=AppUpdater.checkAndDownload(context)}}
      else{WorkManager.getInstance(context).cancelUniqueWork("hisaab-auto-update");updateStatus="Automatic update checks are off."}
     },{scope.launch{updateStatus="Checking for updates…";updateStatus=AppUpdater.checkAndDownload(context)}},{scope.launch{updateStatus=AppUpdater.installIfDownloaded(context)?: "No downloaded update is ready."}})
     else->InfoScreen(screen,"This module is being built on the same offline database foundation.")
    }
   }
  }
 }
 if(dialog!=null){
  when(dialog){
   "PARTY"->PartyDialog({dialog=null},{n,p,a,g,o,t->vm.saveParty(null,n,p,a,g,o,t);dialog=null})
   "PRODUCT"->ProductDialog({dialog=null},{n,s,u,sp,pp,stock,low->vm.saveProduct(null,n,s,u,sp,pp,stock,low);dialog=null})
   "SALE","PURCHASE","EXPENSE","PAYMENT_IN","PAYMENT_OUT"->TransactionDialog(dialog!!,parties,products,{dialog=null},{type,pid,prod,qty,rate,amount,paid,note->vm.addTransaction(type,pid,prod,qty,rate,amount,paid,System.currentTimeMillis(),note);dialog=null})
  }
 }
}

@Composable private fun DashboardScreen(tx:List<TransactionEntity>,products:List<ProductEntity>,parties:List<PartyEntity>,navigate:(String)->Unit,add:(String)->Unit){
 val sales=tx.filter{it.type=="SALE"}.sumOf{it.amountPaise}
 val purchases=tx.filter{it.type=="PURCHASE"}.sumOf{it.amountPaise}
 val expenses=tx.filter{it.type=="EXPENSE"}.sumOf{it.amountPaise}
 val receivable=tx.filter{it.type=="SALE"}.sumOf{(it.amountPaise-it.paidPaise).coerceAtLeast(0)}-tx.filter{it.type=="PAYMENT_IN"}.sumOf{it.amountPaise}
 val payable=tx.filter{it.type=="PURCHASE"}.sumOf{(it.amountPaise-it.paidPaise).coerceAtLeast(0)}-tx.filter{it.type=="PAYMENT_OUT"}.sumOf{it.amountPaise}
 LazyColumn(verticalArrangement=Arrangement.spacedBy(13.dp),contentPadding=PaddingValues(bottom=18.dp)){
  item{Card(colors=CardDefaults.cardColors(containerColor=DeepGreen),shape=RoundedCornerShape(23.dp)){Column(Modifier.fillMaxWidth().padding(20.dp)){Text("Business snapshot",color=Color.White.copy(.72f),fontSize=12.sp);Text(formatMoney(sales-purchases-expenses),fontSize=30.sp,fontWeight=FontWeight.Bold,color=Color.White);Text("Sales − purchases − expenses · recorded total",color=Color.White.copy(.7f),fontSize=11.sp);Spacer(Modifier.height(18.dp));Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween){AmountMini("To receive",receivable);AmountMini("To pay",payable)}}}}
  item{Row(horizontalArrangement=Arrangement.spacedBy(10.dp)){MetricCard("Sales",formatMoney(sales),Modifier.weight(1f),Icons.Rounded.TrendingUp);MetricCard("Purchases",formatMoney(purchases),Modifier.weight(1f),Icons.Rounded.ShoppingCart)}}
  item{Row(horizontalArrangement=Arrangement.spacedBy(10.dp)){MetricCard("Expenses",formatMoney(expenses),Modifier.weight(1f),Icons.Rounded.Receipt);MetricCard("Products",products.size.toString(),Modifier.weight(1f),Icons.Rounded.Inventory2)}}
  item{Text("Quick actions",fontWeight=FontWeight.Bold,fontSize=18.sp,color=Ink)}
  item{Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){ActionTile("New sale",Icons.Rounded.AddShoppingCart,Modifier.weight(1f)){add("SALE")};ActionTile("Purchase",Icons.Rounded.ShoppingBag,Modifier.weight(1f)){add("PURCHASE")};ActionTile("Expense",Icons.Rounded.Payments,Modifier.weight(1f)){add("EXPENSE")}}}
  item{SectionHeader("Recent activity","View all"){navigate("Reports")}}
  if(tx.isEmpty())item{EmptyState("No transactions yet","Add a sale, purchase or expense to start your books.")}
  items(tx.take(6),key={it.id}){TransactionRow(it)}
  item{SectionHeader("Business","")}
  item{Row(horizontalArrangement=Arrangement.spacedBy(10.dp)){MetricCard("Parties",parties.size.toString(),Modifier.weight(1f),Icons.Rounded.People);MetricCard("Low stock",products.count{it.stockMilli<=it.lowStockMilli}.toString(),Modifier.weight(1f),Icons.Rounded.Warning)}}
 }
}

@Composable private fun TransactionScreen(type:String,items:List<TransactionEntity>,parties:List<PartyEntity>,products:List<ProductEntity>,add:()->Unit,cancel:(Long)->Unit){
 Column(Modifier.fillMaxSize()){
  Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween,verticalAlignment=Alignment.CenterVertically){Text(if(type=="SALE")"Sales invoices" else "Purchase records",fontWeight=FontWeight.SemiBold,color=Muted,fontSize=12.sp);Button(onClick=add,colors=ButtonDefaults.buttonColors(containerColor=Green),contentPadding=PaddingValues(horizontal=14.dp,vertical=8.dp)){Icon(Icons.Rounded.Add,null);Text("Add")}}
  if(items.isEmpty())EmptyState("Nothing recorded yet","Use Add to create your first entry.")
  else LazyColumn(contentPadding=PaddingValues(top=12.dp,bottom=20.dp),verticalArrangement=Arrangement.spacedBy(9.dp)){items(items,key={it.id}){tx->TransactionRow(tx, onCancel={cancel(tx.id)})}}
 }
}

@Composable private fun InventoryScreen(products:List<ProductEntity>,add:()->Unit,delete:(Long)->Unit){
 Column(Modifier.fillMaxSize()){
  Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween,verticalAlignment=Alignment.CenterVertically){Text("${products.size} products",color=Muted,fontSize=12.sp);Button(onClick=add,colors=ButtonDefaults.buttonColors(containerColor=Green)){Icon(Icons.Rounded.Add,null);Text("Add product")}}
  if(products.isEmpty())EmptyState("Your inventory is empty","Add products with opening stock and sale/purchase rates.")
  else LazyColumn(contentPadding=PaddingValues(top=12.dp,bottom=20.dp),verticalArrangement=Arrangement.spacedBy(9.dp)){items(products,key={it.id}){p->Card(colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(16.dp)){Row(Modifier.fillMaxWidth().padding(15.dp),verticalAlignment=Alignment.CenterVertically){Column(Modifier.weight(1f)){Text(p.name,fontWeight=FontWeight.SemiBold,color=Ink);Text("SKU: ${p.sku.ifBlank{"—"}} · ${p.unit}",fontSize=11.sp,color=Muted);Text("Sale ${formatMoney(p.salePricePaise)} · Purchase ${formatMoney(p.purchasePricePaise)}",fontSize=11.sp,color=Muted)};Column(horizontalAlignment=Alignment.End){Text(formatQuantity(p.stockMilli),fontWeight=FontWeight.Bold,color=if(p.stockMilli<=p.lowStockMilli)Color(0xFFB45309) else Green);Text("In stock",fontSize=10.sp,color=Muted);TextButton(onClick={delete(p.id}){Text("Delete",color=Color(0xFFB45309))}}}}}}}
 }
}

@Composable private fun PartyScreen(parties:List<PartyEntity>,add:()->Unit,delete:(Long)->Unit){
 Column(Modifier.fillMaxSize()){
  Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween,verticalAlignment=Alignment.CenterVertically){Text("${parties.size} parties",color=Muted,fontSize=12.sp);Button(onClick=add,colors=ButtonDefaults.buttonColors(containerColor=Green)){Icon(Icons.Rounded.Add,null);Text("Add party")}}
  if(parties.isEmpty())EmptyState("No parties added","Add customers and suppliers to link transactions.")
  else LazyColumn(contentPadding=PaddingValues(top=12.dp,bottom=20.dp),verticalArrangement=Arrangement.spacedBy(9.dp)){items(parties,key={it.id}){p->Card(colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(16.dp)){Row(Modifier.fillMaxWidth().padding(15.dp),verticalAlignment=Alignment.CenterVertically){Column(Modifier.weight(1f)){Text(p.name,fontWeight=FontWeight.SemiBold,color=Ink);Text(p.phone.ifBlank{"No phone number"},fontSize=12.sp,color=Muted);if(p.gstin.isNotBlank())Text("GSTIN ${p.gstin}",fontSize=11.sp,color=Muted)};TextButton(onClick={delete(p.id)}){Text("Delete",color=Color(0xFFB45309))}}}}}
 }
}

@Composable private fun PaymentScreen(items:List<TransactionEntity>,add:(String)->Unit,cancel:(Long)->Unit){
 Column(Modifier.fillMaxSize()){
  Row(horizontalArrangement=Arrangement.spacedBy(8.dp)){Button(onClick={add("PAYMENT_IN")},modifier=Modifier.weight(1f),colors=ButtonDefaults.buttonColors(containerColor=Green)){Text("Receive")};OutlinedButton(onClick={add("PAYMENT_OUT")},modifier=Modifier.weight(1f)){Text("Pay")}}
  if(items.isEmpty())EmptyState("No payments yet","Record money received from customers or paid to suppliers.")
  else LazyColumn(contentPadding=PaddingValues(top=12.dp,bottom=20.dp),verticalArrangement=Arrangement.spacedBy(9.dp)){items(items,key={it.id}){TransactionRow(it,onCancel={cancel(it.id)})}}
 }
}

@Composable private fun ReportsScreen(tx:List<TransactionEntity>,products:List<ProductEntity>){
 val sales=tx.filter{it.type=="SALE"}.sumOf{it.amountPaise};val purchase=tx.filter{it.type=="PURCHASE"}.sumOf{it.amountPaise};val expense=tx.filter{it.type=="EXPENSE"}.sumOf{it.amountPaise}
 val stockValue=products.sumOf{it.stockMilli*it.purchasePricePaise/1000}
 LazyColumn(verticalArrangement=Arrangement.spacedBy(10.dp),contentPadding=PaddingValues(bottom=20.dp)){
  item{Text("Recorded totals across all dates",fontSize=12.sp,color=Muted)}
  item{ReportLine("Total sales",sales)};item{ReportLine("Total purchases",purchase)};item{ReportLine("Expenses",expense)};item{ReportLine("Estimated stock at purchase rate",stockValue)}
  item{Card(colors=CardDefaults.cardColors(containerColor=Mint),shape=RoundedCornerShape(15.dp)){Text("These are operational summaries, not a certified Profit & Loss or Balance Sheet. Full double-entry accounting, GST breakup and period filters are not yet enabled.",Modifier.padding(15.dp),fontSize=12.sp,color=DeepGreen)}}
 }
}

@Composable private fun AccountingScreen(tx:List<TransactionEntity>,parties:List<PartyEntity>){
 LazyColumn(verticalArrangement=Arrangement.spacedBy(9.dp),contentPadding=PaddingValues(bottom=20.dp)){
  item{Text("Party ledger overview",fontSize=12.sp,color=Muted)}
  items(parties,key={it.id}){p->
   val entries=tx.filter{it.partyId==p.id}
   val opening=if(p.balanceType=="PAYABLE")-p.openingBalancePaise else p.openingBalancePaise
   val balance=opening+entries.sumOf{when(it.type){"SALE"->it.amountPaise;"PURCHASE"->-it.amountPaise;"PAYMENT_IN"->-it.amountPaise;"PAYMENT_OUT"->it.amountPaise;else->0L}}
   Card(colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(15.dp)){Row(Modifier.fillMaxWidth().padding(15.dp),verticalAlignment=Alignment.CenterVertically){Text(p.name,Modifier.weight(1f),fontWeight=FontWeight.SemiBold,color=Ink);Text(formatMoney(balance),fontWeight=FontWeight.Bold,color=if(balance>=0)Green else Color(0xFFB45309))}}
  }
  item{Text("A positive balance means customer receivable; a negative balance means supplier payable. Opening balances and payment allocation need the next ledger phase.",fontSize=11.sp,color=Muted)}
 }
}

@Composable private fun MoreScreen(open:(String)->Unit){
 val modules=listOf("Parties" to Icons.Rounded.People,"Payments" to Icons.Rounded.Payments,"Expenses" to Icons.Rounded.Receipt,"Accounting" to Icons.Rounded.AccountBalance,"Profit & Loss" to Icons.Rounded.Assessment,"GST & Tax" to Icons.Rounded.ReceiptLong,"Reports" to Icons.Rounded.BarChart,"Backup & Restore" to Icons.Rounded.Backup,"Settings" to Icons.Rounded.Settings)
 LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp),contentPadding=PaddingValues(bottom=20.dp)){items(modules){(name,icon)->Card(onClick={open(name)},colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(15.dp)){Row(Modifier.fillMaxWidth().padding(16.dp),verticalAlignment=Alignment.CenterVertically){Icon(icon,null,tint=Green);Spacer(Modifier.width(13.dp));Text(name,Modifier.weight(1f),fontWeight=FontWeight.SemiBold,color=Ink);Icon(Icons.Rounded.ChevronRight,null,tint=Muted)}}}}
}

@Composable private fun SettingsScreen(auto:Boolean,status:String,toggle:(Boolean)->Unit,check:()->Unit,install:()->Unit){
 LazyColumn(verticalArrangement=Arrangement.spacedBy(12.dp),contentPadding=PaddingValues(bottom=20.dp)){
  item{Card(colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(18.dp)){Column(Modifier.padding(16.dp)){Row(verticalAlignment=Alignment.CenterVertically){Column(Modifier.weight(1f)){Text("Automatic updates",fontWeight=FontWeight.Bold,color=Ink,fontSize=17.sp);Text("Check GitHub Releases periodically",color=Muted,fontSize=12.sp)};Switch(checked=auto,onCheckedChange=toggle)};HorizontalDivider(Modifier.padding(vertical=12.dp));Text("Version ${BuildConfig.VERSION_NAME}",fontSize=13.sp,color=Ink);Text(status,fontSize=12.sp,color=Muted,modifier=Modifier.padding(top=7.dp))}}}
  item{Button(onClick=check,modifier=Modifier.fillMaxWidth(),colors=ButtonDefaults.buttonColors(containerColor=Green)){Icon(Icons.Rounded.Refresh,null);Spacer(Modifier.width(8.dp));Text("Check for updates")}}
  item{OutlinedButton(onClick=install,modifier=Modifier.fillMaxWidth()){Icon(Icons.Rounded.SystemUpdateAlt,null);Spacer(Modifier.width(8.dp));Text("Install downloaded update")}}
  item{InfoCard("Offline storage","All parties, products and transactions are stored locally on this device. No account or internet is required for daily entry.")}
  item{InfoCard("Data safety","Create a backup before changing devices or reinstalling. Backup and restore is not yet available in this build.")}
 }
}

@Composable private fun TransactionDialog(type:String,parties:List<PartyEntity>,products:List<ProductEntity>,close:()->Unit,save:(String,Long?,Long?,Long,Long,Long,Long,String)->Unit){
 var partyId by remember{mutableStateOf<Long?>(null)}
 var productId by remember{mutableStateOf<Long?>(null)}
 var qty by remember{mutableStateOf("1")}
 var rate by remember{mutableStateOf("")}
 var amount by remember{mutableStateOf("")}
 var paid by remember{mutableStateOf("0")}
 var note by remember{mutableStateOf("")}
 var validationError by remember{mutableStateOf("")}
 val selected=products.firstOrNull{it.id==productId}
 LaunchedEffect(selected,type){if(selected!=null){rate=if(type=="PURCHASE")BigMoney(selected.purchasePricePaise) else BigMoney(selected.salePricePaise)}}
 val total=runCatching{if(type=="SALE"||type=="PURCHASE")parseMoneyPaise(rate).let{(parseQuantityMilli(qty)*it/1000)} else parseMoneyPaise(amount)}.getOrDefault(0L)
 AlertDialog(onDismissRequest=close,title={Text(when(type){"SALE"->"New sale";"PURCHASE"->"New purchase";"EXPENSE"->"Add expense";"PAYMENT_IN"->"Receive payment";else->"Make payment"})},text={
  Column(verticalArrangement=Arrangement.spacedBy(9.dp),modifier=Modifier.heightIn(max=470.dp).widthIn(min=270.dp).verticalScroll(rememberScrollState())){
   if(type in listOf("SALE","PURCHASE","PAYMENT_IN","PAYMENT_OUT"))ChoiceField("Party",parties.map{it.id to it.name},partyId,{partyId=it})
   if(type in listOf("SALE","PURCHASE")){
    ChoiceField("Product",products.map{it.id to it.name},productId,{productId=it})
    InputField("Quantity",qty,{qty=it},KeyboardType.Decimal)
    InputField("Rate (₹)",rate,{rate=it},KeyboardType.Decimal)
    Text("Line total  ${formatMoney(total)}",fontWeight=FontWeight.Bold,color=Green)
   }else InputField("Amount (₹)",amount,{amount=it},KeyboardType.Decimal)
   InputField("Paid now (₹)",paid,{paid=it},KeyboardType.Decimal)
   InputField("Note",note,{note=it})
   if(validationError.isNotBlank())Text(validationError,color=Color(0xFFB42318),fontSize=12.sp)
  }
 },confirmButton={TextButton(onClick={
  try{
   val a=total
   val p=if(type=="PAYMENT_IN"||type=="PAYMENT_OUT") a else parseMoneyPaise(paid)
   val q=if(type in listOf("SALE","PURCHASE"))parseQuantityMilli(qty) else 0L
   val r=if(type in listOf("SALE","PURCHASE"))parseMoneyPaise(rate) else 0L
   if(type in listOf("SALE","PURCHASE")&&productId==null)error("Select a product") else if(type in listOf("SALE","PURCHASE")&&q<=0)error("Enter quantity") else if(p>a)error("Paid amount cannot exceed total") else save(type,partyId,productId,q,r,a,p,note)
  }catch(e:Exception){validationError=e.message?:"Check the entered values"}
 }){Text("Save",color=Green)}},dismissButton={TextButton(onClick=close){Text("Cancel")}})
}

@Composable private fun PartyDialog(close:()->Unit,save:(String,String,String,String,Long,String)->Unit){
 var name by remember{mutableStateOf("")};var phone by remember{mutableStateOf("")};var address by remember{mutableStateOf("")};var gst by remember{mutableStateOf("")};var opening by remember{mutableStateOf("0")};var type by remember{mutableStateOf("RECEIVABLE")};var validationError by remember{mutableStateOf("")}
 AlertDialog(onDismissRequest=close,title={Text("Add party")},text={Column(verticalArrangement=Arrangement.spacedBy(8.dp),modifier=Modifier.heightIn(max=450.dp).verticalScroll(rememberScrollState())){InputField("Name *",name,{name=it});InputField("Phone",phone,{phone=it},KeyboardType.Phone);InputField("Address",address,{address=it});InputField("GSTIN",gst,{gst=it});InputField("Opening balance (₹)",opening,{opening=it},KeyboardType.Decimal);ChoiceField("Opening balance type",listOf(1L to "Receivable",2L to "Payable"),if(type=="RECEIVABLE")1 else 2,{type=if(it==1L)"RECEIVABLE" else "PAYABLE"});if(validationError.isNotBlank())Text(validationError,color=Color.Red,fontSize=12.sp)}},confirmButton={TextButton(onClick={try{if(name.isBlank())error("Name is required") else save(name,phone,address,gst,parseMoneyPaise(opening),type)}catch(e:Exception){validationError=e.message?:"Invalid value"}}){Text("Save",color=Green)}},dismissButton={TextButton(onClick=close){Text("Cancel")}})
}

@Composable private fun ProductDialog(close:()->Unit,save:(String,String,String,Long,Long,Long,Long)->Unit){
 var name by remember{mutableStateOf("")};var sku by remember{mutableStateOf("")};var unit by remember{mutableStateOf("PCS")};var sale by remember{mutableStateOf("0")};var purchase by remember{mutableStateOf("0")};var stock by remember{mutableStateOf("0")};var low by remember{mutableStateOf("0")};var validationError by remember{mutableStateOf("")}
 AlertDialog(onDismissRequest=close,title={Text("Add product")},text={Column(verticalArrangement=Arrangement.spacedBy(8.dp),modifier=Modifier.heightIn(max=450.dp)){InputField("Product name *",name,{name=it});InputField("SKU / code",sku,{sku=it});ChoiceField("Unit",listOf(1L to "PCS",2L to "KG",3L to "LTR",4L to "BOX",5L to "MTR"),listOf("PCS","KG","LTR","BOX","MTR").indexOf(unit).toLong()+1L,{unit=mapOf(1L to "PCS",2L to "KG",3L to "LTR",4L to "BOX",5L to "MTR")[it]?: "PCS"});InputField("Sale price (₹)",sale,{sale=it},KeyboardType.Decimal);InputField("Purchase price (₹)",purchase,{purchase=it},KeyboardType.Decimal);InputField("Opening stock",stock,{stock=it},KeyboardType.Decimal);InputField("Low stock alert",low,{low=it},KeyboardType.Decimal);if(validationError.isNotBlank())Text(validationError,color=Color.Red,fontSize=12.sp)}},confirmButton={TextButton(onClick={try{if(name.isBlank())error("Product name is required") else save(name,sku,unit,parseMoneyPaise(sale),parseMoneyPaise(purchase),parseQuantityMilli(stock),parseQuantityMilli(low))}catch(e:Exception){validationError=e.message?:"Invalid value"}}){Text("Save",color=Green)}},dismissButton={TextButton(onClick=close){Text("Cancel")}})
}

@Composable private fun ChoiceField(label:String,options:List<Pair<Long,String>>,selected:Long?,onSelect:(Long)->Unit){
 var expanded by remember{mutableStateOf(false)}
 Column {Text(label,fontSize=11.sp,color=Muted);Box{OutlinedButton(onClick={expanded=true},modifier=Modifier.fillMaxWidth(),shape=RoundedCornerShape(12.dp)){Text(options.firstOrNull{it.first==selected}?.second?: "Select",Modifier.weight(1f),color=Ink);Icon(Icons.Rounded.ArrowDropDown,null)};DropdownMenu(expanded=expanded,onDismissRequest={expanded=false}){options.forEach{(id,name)->DropdownMenuItem(text={Text(name)},onClick={onSelect(id);expanded=false})}}}}
}
@Composable private fun InputField(label:String,value:String,onChange:(String)->Unit,type:KeyboardType=KeyboardType.Text){
 OutlinedTextField(value=value,onValueChange=onChange,label={Text(label)},modifier=Modifier.fillMaxWidth(),singleLine=true,shape=RoundedCornerShape(12.dp),keyboardOptions=KeyboardOptions(keyboardType=type))
}

@Composable private fun TransactionRow(tx:TransactionEntity,onCancel:(()->Unit)?=null){
 Card(colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(15.dp)){Row(Modifier.fillMaxWidth().padding(14.dp),verticalAlignment=Alignment.CenterVertically){Column(Modifier.weight(1f)){Text(tx.partyNameSnapshot.ifBlank{tx.productNameSnapshot.ifBlank{tx.type.replace('_',' ')}},fontWeight=FontWeight.SemiBold,color=Ink);Text("${tx.invoiceNo} · ${java.text.SimpleDateFormat("dd MMM yyyy",java.util.Locale.getDefault()).format(java.util.Date(tx.dateMillis))}",fontSize=11.sp,color=Muted);if(tx.note.isNotBlank())Text(tx.note,fontSize=11.sp,color=Muted)};Column(horizontalAlignment=Alignment.End){Text(formatMoney(tx.amountPaise),fontWeight=FontWeight.Bold,color=if(tx.type=="EXPENSE"||tx.type=="PURCHASE"||tx.type=="PAYMENT_OUT")Color(0xFFB45309) else Green);Text("Due ${formatMoney(tx.duePaise)}",fontSize=10.sp,color=Muted);if(onCancel!=null)TextButton(onClick=onCancel){Text("Cancel",fontSize=11.sp,color=Color(0xFFB42318))}}}}}
@Composable private fun AmountMini(label:String,value:Long){Column{Text(label,color=Color.White.copy(.7f),fontSize=11.sp);Text(formatMoney(value),color=Color.White,fontWeight=FontWeight.Bold,fontSize=15.sp)}}
@Composable private fun MetricCard(title:String,value:String,modifier:Modifier,icon:androidx.compose.ui.graphics.vector.ImageVector){Card(modifier,colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(17.dp)){Column(Modifier.padding(14.dp)){Icon(icon,null,tint=Green);Spacer(Modifier.height(8.dp));Text(title,color=Muted,fontSize=11.sp);Text(value,color=Ink,fontSize=18.sp,fontWeight=FontWeight.Bold)}}}
@Composable private fun ActionTile(title:String,icon:androidx.compose.ui.graphics.vector.ImageVector,modifier:Modifier,onClick:()->Unit){Card(onClick=onClick,modifier=modifier,colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(15.dp)){Column(Modifier.padding(12.dp),horizontalAlignment=Alignment.CenterHorizontally){Icon(icon,null,tint=Green);Spacer(Modifier.height(6.dp));Text(title,fontSize=11.sp,fontWeight=FontWeight.SemiBold,color=Ink)}}}
@Composable private fun SectionHeader(title:String,action:String,onClick:()->Unit){Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween,verticalAlignment=Alignment.CenterVertically){Text(title,fontWeight=FontWeight.Bold,fontSize=17.sp,color=Ink);if(action.isNotBlank())TextButton(onClick=onClick){Text(action,color=Green)}}}
@Composable private fun EmptyState(title:String,subtitle:String){Column(Modifier.fillMaxWidth().padding(vertical=40.dp),horizontalAlignment=Alignment.CenterHorizontally){Icon(Icons.Rounded.Inbox,null,tint=Muted,modifier=Modifier.size(38.dp));Spacer(Modifier.height(12.dp));Text(title,fontWeight=FontWeight.SemiBold,color=Ink);Text(subtitle,color=Muted,fontSize=12.sp)}}
@Composable private fun ReportLine(label:String,value:Long){Card(colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(13.dp)){Row(Modifier.fillMaxWidth().padding(15.dp),horizontalArrangement=Arrangement.SpaceBetween){Text(label,color=Ink,fontSize=13.sp);Text(formatMoney(value),color=Ink,fontWeight=FontWeight.Bold,fontSize=13.sp)}}}
@Composable private fun InfoCard(title:String,body:String){Card(colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(15.dp)){Column(Modifier.padding(15.dp)){Text(title,fontWeight=FontWeight.SemiBold,color=Ink);Text(body,fontSize=12.sp,color=Muted,modifier=Modifier.padding(top=5.dp))}}}
@Composable private fun InfoScreen(title:String,body:String){Column(Modifier.fillMaxSize()){InfoCard(title,body)}}
private fun BigMoney(paise:Long)=java.math.BigDecimal.valueOf(paise).movePointLeft(2).stripTrailingZeros().toPlainString()
