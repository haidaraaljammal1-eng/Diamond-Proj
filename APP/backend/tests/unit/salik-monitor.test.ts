import { test } from "node:test";
import assert from "node:assert/strict";
import { approved, money, normalize, pageCount, correctAccount, pending, tableRow } from "../../src/tars-worker/salik/parse";
import { slot, mergeRead, validateRows } from "../../src/modules/integrations/tars-portal/salik/read-model";
import { decodeTrips } from "../../src/modules/integrations/tars-portal/salik/export";

test("Dubai company half-days alternate at the hour even through midnight",()=>{
  for(let h=0;h<24;h++) {
    const start=Date.UTC(2026,1,1,h-4);
    assert.equal(slot(start).company,h%2===0?"UNIQUE":"ELITE");
    assert.equal(slot(start+3599999).hour,slot(start).hour);
    assert.notEqual(slot(start-1).company,slot(start).company);
  }
});
test("exact destinations only",()=>{
  assert(approved("https://customers.salik.ae/ar/account/trips"));
  assert(approved("https://id.salik.ae/core/web/login"));
  for(const url of ["https://salik.ae.invalid","https://customers.salik.ae:444","http://id.salik.ae",
    "https://example.org@id.salik.ae","file:///tmp/x","https://id.salik.ae.test/","invalid"])
    assert(!approved(url));
});
test("no missing or ambiguous company",()=>{
  assert(correctAccount("رقم الحساب: ١٢٣٤","1234"));
  assert(!correctAccount("رقم الحساب: 12345","1234"));
  assert(!correctAccount("رقم الحساب: 1234 رقم الحساب: 4321","1234"));
  assert(!correctAccount("تسجيل الدخول","1234"));
});
test("Arabic digits and integer fils",()=>{
  assert.equal(normalize("٤٦"),"46");
  assert.equal(money("٦٫٣٠ درهم"),630);
  assert.equal(money("1,234.20"),123420);
  assert.equal(money("0.00"),0);
  assert.equal(money("4.2"),420);
  for(const invalid of ["","-2","3.001","1,5","5.00 3.00"]) assert.throws(()=>money(invalid));
});
test("portal count is mandatory, including zero",()=>{
  assert.equal(pageCount("العدد الإجمالي: ٢٥٦"),256);
  assert.equal(pageCount("العدد الإجمالي: 0"),0);
  assert.throws(()=>pageCount("loading"));
});
const sample="بيانات اللوحة AB 0123 دبي، خصوصي تاريخ الرحلة ١٩ ديسمبر ٢٠٢٦ وقت الرحلة 04:17:30 ص بوابة العبور جسر الاختبار رقم العملية 01234567890 إعادة التعبئة قبل 29 ديسمبر 2026 11:59:59 ص المبلغ الإجمالي (شامل ضريبة القيمة المضافة) 6.30 رسوم التعرفة";
test("pending trip preserves reference, plate, fee and deadline",()=>{
  const item=pending(sample);
  assert.equal(item.ref,"01234567890");
  assert.equal(item.plate,"AB 0123");
  assert.equal(item.place,"جسر الاختبار");
  assert.equal(item.due,630);
  assert.match(item.expires,/29 ديسمبر/);
  assert.throws(()=>pending(sample.replace("رقم العملية","")));
});
test("parking preserves total and remaining balances independently",()=>{
  const h=["التاريخ","المدة","اللوحة","الموقع","المنطقة","المبلغ (درهم)","المبلغ المستحق (درهم)"];
  const v=["12 ديسمبر 2026","1","AB 123","مثال","A1","20.00","0"];
  const p=tableRow(h,v,"رقم العملية 0012",true);
  assert.equal(p.due,0); assert.equal(p.amount,2000);
  assert.throws(()=>tableRow(h,v,"",true));
});
test("a violation has a source reference and status",()=>{
  const v=tableRow(["تاريخ المخالفة","رقم اللوحة","نوع المخالفة","المبلغ","الحالة","رقم المخالفة"],
    ["يوم","AB 123","حالة اختبار","50.00","غير مدفوعة","0123"],"",false);
  assert.equal(v.amount,5000);assert.equal(v.ref,"0123");
});
test("detect duplicates and incomplete reports",()=>{
  const item=pending(sample);
  assert.throws(()=>validateRows([item,item]));
  assert.throws(()=>validateRows([item],2));
  validateRows([item],1);
});
test("partial read retains good data and its last observation time",()=>{
  const old={balance:100,feeds:{trips:{rows:[pending(sample)],checked:"yesterday"}}};
  const merged=mergeRead(old,{feeds:{trips:{rows:[],checked:"now",warning:"COUNT_MISMATCH"}}});
  assert.equal(merged.balance,100);
  assert.equal(merged.feeds.trips?.rows.length,1);
  assert.equal(merged.feeds.trips?.checked,"yesterday");
  assert.equal(merged.feeds.trips?.warning,"COUNT_MISMATCH");
  assert.deepEqual(mergeRead(old,{feeds:{}}),old);
});
test("reject empty and oversized files before parsing",async()=>{
  for(const size of [0,5242881]) await assert.rejects(decodeTrips(Buffer.alloc(size),"123"),/EXPORT_SIZE/);
});
