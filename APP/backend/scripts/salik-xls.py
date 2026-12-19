"""Decode the Arabic ViewTripsAr BIFF8 report from stdin. No files or network."""
import datetime as dt
import io
import json
import re
import sys
from decimal import Decimal
import xlrd

MONTHS = "يناير فبراير مارس أبريل مايو يونيو يوليو أغسطس سبتمبر أكتوبر نوفمبر ديسمبر".split()
TZ = dt.timezone(dt.timedelta(hours=4))
LIMIT = 5 * 1024 * 1024


def check(ok):
    if not ok:
        raise ValueError("invalid Salik export")


def clean(value):
    return " ".join(str(value).replace("\u200f", "").replace("\u200e", "").split())


def date(value):
    m = re.fullmatch(r"(\d{1,2})\s*([^\s\d]+)\s*(\d{4})", clean(value))
    check(m)
    return dt.date(int(m[3]), MONTHS.index(m[2]) + 1, int(m[1]))


def stamp(day, clock):
    m = re.fullmatch(r"(0?[1-9]|1[012]):(\d{2}):(\d{2})\s*([صم])", clean(clock))
    check(m)
    hour = int(m[1]) % 12 + (12 if m[4] == "م" else 0)
    return dt.datetime.combine(day, dt.time(hour, int(m[2]), int(m[3]), tzinfo=TZ)).isoformat()


def fils(value):
    amount = Decimal(clean(value)) * 100
    check(amount.is_finite() and 0 <= amount <= 10**10 and amount == amount.to_integral_value())
    return int(amount)


def identifier(value):
    if isinstance(value, float):
        check(value.is_integer() and value < 10**15)
        value = int(value)
    v = clean(value)
    check(re.fullmatch(r"[0-9]{1,32}", v))
    return v


def parse(data):
    check(0 < len(data) <= LIMIT and data.startswith(bytes.fromhex("d0cf11e0a1b11ae1")))
    book = xlrd.open_workbook(file_contents=data, logfile=io.StringIO(), on_demand=True)
    check(book.biff_version == 80 and book.sheet_names() == ["ViewTripsAr"])
    sheet = book.sheet_by_index(0)
    check(15 <= sheet.nrows <= 10032 and sheet.ncols <= 60)
    values = [sheet.row_values(i) for i in range(sheet.nrows)]
    lines = [[clean(v) for v in row] for row in values[:30]]
    pos = next(i for i, row in enumerate(lines) if "رقم الرحلة" in row)
    header = lines[pos]
    meta = [v for row in lines[:pos] for v in row if v]
    check("جميع المركبات" in meta and "نوع الرحلات: جميع أنواع الرحلات" in meta)
    accounts = [m[1] for v in meta if (m := re.fullmatch(r"رقم الحساب\s*:\s*([0-9]+)", v))]
    check(len(accounts) == 1)
    period = next(re.fullmatch(r"الرحلات من (.+) إلى (.+)", v) for v in meta if v.startswith("الرحلات من "))
    check(period)
    start, end = date(period[1]), date(period[2])
    check(start <= end)

    def column(label):
        check(header.count(label) == 1)
        return header.index(label)

    indices = [column(name) for name in (
        "المبلغ الإجمالي (شامل ضريبة القيمة المضافة)", "ضريبة القيمة المضافة 5% (درهم)", "(المبلغ (درهم",
        "الرقم", "الرمز", "الفئة", "الإمارة", "الدولة", "رقم البطاقة", "إتجاه العبور",
        "بوابة العبور", "تاريخ إدراج الرحلة", "وقت الرحلة", "تاريخ الرحلة", "رقم الرحلة")]
    seen, trips, sums = set(), [], [0, 0, 0]
    footer = False
    for raw in values[pos+1:]:
        if not any(clean(v) for v in raw):
            continue
        check(not footer)
        row = [raw[i] for i in indices]
        money = [fils(x) for x in row[:3]]
        if "مجموع الرحلات" in clean(row[9]):
            check(row[8] == len(trips) and sums == money)
            footer = True
            continue
        total, vat, net = money
        check(net + vat == total)
        key = identifier(row[14])
        check(key not in seen)
        seen.add(key)
        day = date(row[13])
        posted = date(row[11])
        check(start <= day <= end and posted >= day)
        check(all(clean(row[i]) for i in (4, 5, 6, 7, 9, 10)))
        trips.append(dict(ref=key, plate=clean(row[4]) + " " + identifier(row[3]),
                          emirate=clean(row[6]), category=clean(row[5]), country=clean(row[7]),
                          at=stamp(day, row[12]), posted=posted.isoformat(), place=clean(row[10]),
                          direction=clean(row[9]), amount=total, tax=vat, net=net))
        sums = [a + b for a, b in zip(sums, money)]
    check(footer and len(trips) <= 10000)
    return dict(account=accounts[0], start=start.isoformat(), end=end.isoformat(),
                rows=trips, gross=sums[0], vat=sums[1], net=sums[2])


if __name__ == "__main__":
    try:
        # Bound child memory if running in the Linux backend image.
        if sys.platform.startswith("linux"):
            import resource
            resource.setrlimit(resource.RLIMIT_AS, (256 << 20, 256 << 20))
        print(json.dumps(parse(sys.stdin.buffer.read(LIMIT+1)), ensure_ascii=True))
    except Exception:
        sys.exit("SALIK_EXPORT_INVALID")
