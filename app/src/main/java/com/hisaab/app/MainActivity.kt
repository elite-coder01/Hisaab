package com.hisaab.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.work.*
import kotlinx.coroutines.launch
import java.util.concurrent.TimeUnit

private val Green=Color(0xFF16845B); private val Mint=Color(0xFFE5F3EB); private val Bg=Color(0xFFF4F6F4); private val Ink=Color(0xFF202A24)
class MainActivity:ComponentActivity(){
 override fun onCreate(savedInstanceState:Bundle?){
  super.onCreate(savedInstanceState)
  WindowCompat.setDecorFitsSystemWindows(window,false); window.statusBarColor=Color.Transparent.toArgb()
  WindowCompat.getInsetsController(window,window.decorView).isAppearanceLightStatusBars=true
  setContent { HisaabHome() }
 }
}
@Composable private fun HisaabHome(){
 var page by remember { mutableStateOf("Home") }
 val context=androidx.compose.ui.platform.LocalContext.current
 var autoUpdate by remember { mutableStateOf(AppUpdater.isAutoUpdateEnabled(context)) }
 var updateStatus by remember { mutableStateOf("Updates are checked automatically when enabled.") }
 val scope= rememberCoroutineScope()
 val pages=listOf("Home","Sales","Purchase","Inventory","More")
 LaunchedEffect(Unit) {
  if(autoUpdate) {
   val request=PeriodicWorkRequestBuilder<UpdateWorker>(12,TimeUnit.HOURS).build()
   WorkManager.getInstance(context).enqueueUniquePeriodicWork("hisaab-auto-update",ExistingPeriodicWorkPolicy.KEEP,request)
   updateStatus=AppUpdater.checkAndDownload(context)
  }
  AppUpdater.installIfDownloaded(context)?.let { updateStatus=it }
 }
 Scaffold(containerColor=Bg,bottomBar={NavigationBar(containerColor=Color.White){pages.forEach{p->NavigationBarItem(selected=page==p,onClick={page=p},icon={when(p){"Home"->Icon(Icons.Rounded.Home,null);"Sales"->Icon(Icons.Rounded.ReceiptLong,null);"Purchase"->Icon(Icons.Rounded.ShoppingBag,null);"Inventory"->Icon(Icons.Rounded.Inventory2,null);else->Icon(Icons.Rounded.Menu,null)}},label={Text(p,fontSize=10.sp)},colors=NavigationBarItemDefaults.colors(selectedIconColor=Green,indicatorColor=Mint,selectedTextColor=Green))}}}){pad->
  Column(Modifier.fillMaxSize().padding(pad).padding(horizontal=18.dp)){
   Row(Modifier.fillMaxWidth().padding(top=32.dp,bottom=18.dp),verticalAlignment=Alignment.CenterVertically){Column(Modifier.weight(1f)){Text("HISAAB",color=Green,fontWeight=FontWeight.ExtraBold,letterSpacing=2.sp,fontSize=12.sp);Text(if(page=="Home")"Business overview" else page,fontSize=25.sp,fontWeight=FontWeight.Bold,color=Ink)};Icon(Icons.Rounded.AccountCircle,null,tint=Green)}
   when(page){
    "Home"->Dashboard()
    "More"->listOf("Parties","Payments","Expenses","Accounting","Profit & Loss","Balance Sheet","Cash Flow","GST & Tax","Reports","Backup & Restore","Settings").forEach{Module(it){page=if(it=="Settings")"Settings" else it}}
    "Settings"->UpdateSettings(autoUpdate,updateStatus,{enabled->
      autoUpdate=enabled; AppUpdater.setAutoUpdateEnabled(context,enabled)
      val wm=WorkManager.getInstance(context)
      if(enabled){val req=PeriodicWorkRequestBuilder<UpdateWorker>(12,TimeUnit.HOURS).build();wm.enqueueUniquePeriodicWork("hisaab-auto-update",ExistingPeriodicWorkPolicy.UPDATE,req);scope.launch{updateStatus=AppUpdater.checkAndDownload(context)}}
      else {wm.cancelUniqueWork("hisaab-auto-update");updateStatus="Automatic update checks are off."}
    },{scope.launch{updateStatus="Checking for updates…";updateStatus=AppUpdater.checkAndDownload(context)}},{scope.launch{updateStatus=AppUpdater.installIfDownloaded(context) ?: "No downloaded update is ready."}})
    else->listOf("Overview","Create new","History").forEach{Module("$page $it"){}}
   }
  }
 }
}
@Composable private fun UpdateSettings(auto:Boolean,status:String,onToggle:(Boolean)->Unit,onCheck:()->Unit,onInstall:()->Unit){
 Column(verticalArrangement=Arrangement.spacedBy(14.dp)){
  Card(colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(18.dp)){Column(Modifier.padding(16.dp)){
   Row(verticalAlignment=Alignment.CenterVertically){Column(Modifier.weight(1f)){Text("Automatic updates",fontWeight=FontWeight.Bold,color=Ink,fontSize=17.sp);Text("Check for new HISAAB versions",color=Color.Gray,fontSize=12.sp)};Switch(checked=auto,onCheckedChange=onToggle,colors=SwitchDefaults.colors(checkedTrackColor=Green))}
   HorizontalDivider(Modifier.padding(vertical=12.dp),color=Bg)
   Text("Current version  ${BuildConfig.VERSION_NAME}",color=Ink,fontSize=13.sp)
   Text(status,color=Color.Gray,fontSize=12.sp,modifier=Modifier.padding(top=8.dp))
  }}
  Button(onClick=onCheck,modifier=Modifier.fillMaxWidth(),colors=ButtonDefaults.buttonColors(containerColor=Green)){Icon(Icons.Rounded.Refresh,null);Spacer(Modifier.width(8.dp));Text("Check for updates")}
  OutlinedButton(onClick=onInstall,modifier=Modifier.fillMaxWidth()){Icon(Icons.Rounded.SystemUpdateAlt,null);Spacer(Modifier.width(8.dp));Text("Install downloaded update")}
  Text("Updates download from official HISAAB GitHub Releases. Android will ask you to confirm installation. Your local business data stays on this device.",fontSize=12.sp,color=Color.Gray)
 }
}
@Composable private fun Dashboard(){Column(verticalArrangement=Arrangement.spacedBy(13.dp)){
 Card(colors=CardDefaults.cardColors(containerColor=Green),shape=RoundedCornerShape(22.dp)){Column(Modifier.padding(20.dp)){Text("Net business position",color=Color.White.copy(.75f));Text("₹ 2,48,650",fontSize=31.sp,fontWeight=FontWeight.Bold,color=Color.White);Spacer(Modifier.height(14.dp));Row(horizontalArrangement=Arrangement.spacedBy(30.dp)){Column{Text("To receive",color=Color.White.copy(.75f),fontSize=11.sp);Text("₹ 86,400",color=Color.White,fontWeight=FontWeight.Bold)};Column{Text("To pay",color=Color.White.copy(.75f),fontSize=11.sp);Text("₹ 42,800",color=Color.White,fontWeight=FontWeight.Bold)}}}}
 Row(horizontalArrangement=Arrangement.spacedBy(10.dp)){Stat("Sales","₹ 1.28L",Modifier.weight(1f));Stat("Expenses","₹ 18.4K",Modifier.weight(1f))}
 Card(colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(18.dp)){Column(Modifier.padding(16.dp)){Text("Profit & Loss",fontWeight=FontWeight.Bold,fontSize=17.sp,color=Ink);Text("This month · sample preview figures",color=Color.Gray,fontSize=11.sp);Spacer(Modifier.height(12.dp));Row(horizontalArrangement=Arrangement.spacedBy(10.dp)){Pnl("Gross profit","₹ 38,000",Modifier.weight(1f));Pnl("Net profit","₹ 27,000",Modifier.weight(1f))}}}
 Text("Quick actions",fontSize=17.sp,fontWeight=FontWeight.Bold,color=Ink);Row(horizontalArrangement=Arrangement.spacedBy(9.dp)){listOf("Add sale","Purchase","Expense").forEach{Text(it,Modifier.weight(1f).background(Color.White,RoundedCornerShape(14.dp)).padding(vertical=16.dp),color=Green,fontSize=11.sp,fontWeight=FontWeight.SemiBold)}}
}}
@Composable private fun Stat(name:String,value:String,modifier:Modifier){Card(modifier,colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(17.dp)){Column(Modifier.padding(14.dp)){Text(name,color=Color.Gray,fontSize=12.sp);Text(value,color=Ink,fontSize=20.sp,fontWeight=FontWeight.Bold)}}}
@Composable private fun Pnl(name:String,value:String,modifier:Modifier){Column(modifier.background(Mint,RoundedCornerShape(13.dp)).padding(12.dp)){Text(name,color=Green,fontSize=11.sp);Text(value,color=Ink,fontSize=17.sp,fontWeight=FontWeight.Bold)}}
@Composable private fun Module(name:String,onClick:()->Unit){Card(onClick=onClick,modifier=Modifier.fillMaxWidth().padding(bottom=9.dp),colors=CardDefaults.cardColors(containerColor=Color.White),shape=RoundedCornerShape(15.dp)){Row(Modifier.padding(16.dp),verticalAlignment=Alignment.CenterVertically){Text(name,Modifier.weight(1f),fontWeight=FontWeight.SemiBold,color=Ink);Icon(Icons.Rounded.ChevronRight,null,tint=Green)}}}
