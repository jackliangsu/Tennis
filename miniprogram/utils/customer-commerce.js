const ui = require('./ui')

function quoteView(quote) {
  return {...quote,originalText:ui.money(quote.original),dueText:ui.money(quote.due),
    saving:ui.money(quote.original-quote.due),cancelText:ui.dateTime(quote.cancelAt),
    segments:(quote.segments || []).map(row => ({...row,priceText:ui.money(row.price)}))}
}

function checkout(id, storeId) {
  wx.navigateTo({url:'/pages/customer-orders/index?id='+encodeURIComponent(id) + '&storeId=' + encodeURIComponent(storeId || '')})
}

module.exports = {quoteView,checkout}
