package com.hisaab.app.data

/** Store currency in integer paise. Never use floating-point money. */
data class PnlInput(val sales:Long,val salesReturns:Long,val otherIncome:Long,val openingStock:Long,val purchases:Long,val purchaseReturns:Long,val directExpenses:Long,val closingStock:Long,val operatingExpenses:Long,val indirectExpenses:Long)
data class PnlResult(val netSales:Long,val costOfGoodsSold:Long,val grossProfit:Long,val netProfit:Long)
fun calculatePnl(x:PnlInput):PnlResult { val netSales=x.sales-x.salesReturns; val cogs=x.openingStock+(x.purchases-x.purchaseReturns)+x.directExpenses-x.closingStock; val gross=netSales-cogs; return PnlResult(netSales,cogs,gross,gross+x.otherIncome-x.operatingExpenses-x.indirectExpenses) }
