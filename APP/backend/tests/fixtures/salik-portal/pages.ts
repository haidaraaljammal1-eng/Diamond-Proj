const topBar = (account: string, balance = "٦٫٣٠") => `
<div class="top-bar">
  <div class="account-info">رقم الحساب: ${account}</div>
  <span class="blanceResult">${balance}</span>
</div>`;

export function dashboardHtml(account: string) {
  return `<!DOCTYPE html><html lang="ar"><body dir="rtl">${topBar(account)}</body></html>`;
}

export function pendingHtml(account: string) {
  const card = (ref: string, amount: string) => `
<tr class="open">
  <td><span class="plate-number">AB</span><span class="plate-emirate">0123</span><span class="plate-category">خصوصي</span></td>
  <td>بيانات اللوحة AB 0123 دبي، خصوصي تاريخ الرحلة ١٩ ديسمبر ٢٠٢٦ وقت الرحلة 04:17:30 ص بوابة العبور جسر الاختبار</td>
</tr>
<tr class="table-drop">
  <td colspan="4">رقم العملية ${ref} إعادة التعبئة قبل 29 ديسمبر 2026 11:59:59 ص المبلغ الإجمالي (شامل ضريبة القيمة المضافة) ${amount} رسوم التعرفة</td>
</tr>`;
  return `<!DOCTYPE html><html lang="ar"><body dir="rtl">
${topBar(account)}
<div id="pendingtrips-container">
  <div class="total-amount">إجمالي المبلغ المستحق: 12.60</div>
  <table class="trips-table-static"><tbody>
  ${card("111", "6.30")}
  ${card("222", "6.30")}
  </tbody></table>
  <button id="pendingTripsLoadMore" style="display:none">المزيد</button>
</div></body></html>`;
}

export function pendingLoadMoreHtml(account: string) {
  const extra = `
<tr class="open"><td><span class="plate-number">AB</span><span class="plate-emirate">0123</span></td>
<td>بيانات اللوحة AB 0123 دبي تاريخ الرحلة ١٩ ديسمبر ٢٠٢٦ وقت الرحلة 04:17:30 ص بوابة العبور جسر</td></tr>
<tr class="table-drop"><td colspan="4">رقم العملية 222 إعادة التعبئة قبل 29 ديسمبر 2026 11:59:59 ص المبلغ الإجمالي 6.30</td></tr>`;
  return `<!DOCTYPE html><html lang="ar"><body dir="rtl">
${topBar(account)}
<div id="pendingtrips-container">
  <div class="total-amount">12.60 درهم</div>
  <table class="trips-table-static"><tbody>
  <tr class="open"><td><span class="plate-number">AB</span><span class="plate-emirate">0123</span></td>
  <td>بيانات اللوحة AB 0123 دبي تاريخ الرحلة ١٩ ديسمبر ٢٠٢٦ وقت الرحلة 04:17:30 ص بوابة العبور جسر</td></tr>
  <tr class="table-drop"><td colspan="4">رقم العملية 111 إعادة التعبئة قبل 29 ديسمبر 2026 11:59:59 ص المبلغ الإجمالي 6.30</td></tr>
  </tbody></table>
  <button type="button" id="pendingTripsLoadMore">المزيد</button>
</div>
<script>
document.getElementById('pendingTripsLoadMore').onclick=function(){
  document.querySelector('#pendingtrips-container tbody').insertAdjacentHTML('beforeend', ${JSON.stringify(extra)});
  this.style.display='none';
};
</script></body></html>`;
}

export function parkingHtml(account: string) {
  return `<!DOCTYPE html><html lang="ar"><body dir="rtl">
${topBar(account)}
<form id="FormParkingTrips">
  <input type="radio" id="ParkingRange_7days" checked>
  <select id="ParkingTripeType"><option value="">الكل</option><option value="121001">مدفوع</option></select>
  <input type="checkbox" id="ParkingByAll" checked>
  <button type="submit">تصنيف</button>
</form>
<div id="Parkingtrips-container">
<table id="parkingTripsTable"><thead><tr>
<th>التاريخ</th><th>المدة</th><th>اللوحة</th><th>الموقع</th><th>المنطقة</th><th>المبلغ (درهم)</th><th>المبلغ المستحق (درهم)</th>
</tr></thead><tbody>
<tr class="open">
  <th><span>12 ديسمبر 2026</span></th>
  <td>2</td><td><span class="number">CD 456</span></td>
  <td><span class="word-wrap">موقف A</span></td><td>زون 1</td>
  <td><div class="amount-row"><span class="BoldText">35.50</span></div></td>
  <td><span id="outstandingAmount">35.50</span></td>
</tr>
<tr class="trips-table-drop"><td colspan="7" class="description">
الخدمة موقف عام وقت الدخول 12 ديسمبر 2026 08:00:00 ص وقت الخروج 12 ديسمبر 2026 10:00:00 ص رقم البطاقة 4111 رقم العملية 4455 المبلغ المدفوع 0.00
</td></tr>
</tbody></table></div></body></html>`;
}

export function violationsUnverifiedHtml(account: string) {
  return `<!DOCTYPE html><html lang="ar"><body dir="rtl">
${topBar(account)}
<form id="FormViolationsSearch"><input id="StartDate"><input id="EndDate">
<input type="checkbox" id="ShowPaid"><button type="submit">بحث</button></form>
<div id="accountViolations"><p>لا توجد نتائج بعد التحقق</p></div>
</body></html>`;
}

export function wrongAccountHtml() {
  return dashboardHtml("9999999");
}