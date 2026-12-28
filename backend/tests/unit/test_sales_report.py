"""SALES-REPORT-1 — sales-only report (PDF + .xlsx) and the region filter."""
import io
from datetime import datetime, timezone
from unittest.mock import MagicMock

import pytest

from app.services import sales_report_service as srs

ROWS = [
    {"sale_date": "2026-11-22", "region": "Lagos Sales", "rep_name": "Ada", "customer_name": "A",
     "model": "Ortho", "variant": "6x6", "units": 2, "amount": 400000, "reconciliation_status": "Reconciled"},
    {"sale_date": "2026-11-22", "region": "Abuja Sales", "rep_name": "Bayo", "customer_name": "B",
     "model": "Ortho", "variant": "4x6", "units": 1, "amount": 100000, "reconciliation_status": "Pending"},
    {"sale_date": "2026-11-24", "region": None, "rep_name": None, "customer_name": None,
     "model": "Comfort", "variant": None, "units": 1, "amount": 500000, "reconciliation_status": None},
]
PREV = [
    {"sale_date": "2026-11-16", "region": "Lagos Sales", "model": "Ortho", "rep_name": "Ada",
     "units": 1, "amount": 200000},
]
NOW = datetime(2026, 11, 29, 18, 0, tzinfo=timezone.utc)


def _report(**kw):
    args = dict(org_name="Royal Rest", date_from="2026-11-22", date_to="2026-11-28",
                filters={"region": None, "rep_name": None, "model": None, "variant": None},
                compare_mode="previous_period", compare_rows=PREV,
                compare_from="2026-11-15", compare_to="2026-11-21", now=NOW)
    args.update(kw)
    return srs.build_report(ROWS, **args)


def test_comparison_range_matches_page():
    assert srs.comparison_range("2026-11-22", "2026-11-28", "previous_period") == ("2026-11-15", "2026-11-21")
    assert srs.comparison_range("2026-11-22", "2026-11-28", "year_on_year") == ("2025-11-22", "2025-11-28")
    assert srs.comparison_range("2028-02-29", "2028-02-29", "year_on_year") == ("2027-02-28", "2027-02-28")
    assert srs.comparison_range("2026-11-22", "2026-11-28", "none") is None
    assert srs.comparison_range(None, "2026-11-28", "previous_period") is None


def test_summary_and_comparison():
    s = _report()["summary"]
    assert s["revenue"] == 1_000_000
    assert s["units"] == 4
    assert s["transactions"] == 3
    assert s["average_sale"] == pytest.approx(333_333.33, rel=1e-6)
    assert s["reconciled"] == 400_000 and s["pending"] == 600_000
    assert s["compare"]["revenue_change"] == pytest.approx(400.0)
    assert s["compare"]["transactions_change"] == pytest.approx(200.0)


def test_breakdowns():
    r = _report()
    regions = {x["label"]: x for x in r["by_region"]}
    assert set(regions) == {"Lagos Sales", "Abuja Sales", "Not recorded"}
    assert regions["Lagos Sales"]["share"] == pytest.approx(40.0)
    assert regions["Lagos Sales"]["change"] == pytest.approx(100.0)
    assert regions["Abuja Sales"]["change"] is None          # nothing to compare with
    assert r["by_region"][0]["label"] == "Not recorded"      # biggest first
    assert [x["label"] for x in r["by_day"]] == ["2026-11-22", "2026-11-24"]
    assert {x["label"] for x in r["by_product_size"]} == {"Ortho · 6x6", "Ortho · 4x6", "Comfort · Size not recorded"}
    assert {x["label"] for x in r["by_rep"]} == {"Ada", "Bayo", "Not recorded"}


def test_no_comparison_when_off():
    r = _report(compare_mode="none", compare_rows=None)
    assert "compare" not in r["summary"]
    assert all(x["change"] is None for x in r["by_region"])


def test_xlsx_has_every_section_and_totals():
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(srs.to_xlsx(_report(filters={"region": "Lagos Sales"}))))
    assert wb.sheetnames == ["Summary", "By region", "By rep", "By product", "By product & size", "By day",
                             "Region - Not recorded", "Region - Lagos Sales", "Region - Abuja Sales",
                             "Rep - Not recorded", "Rep - Ada", "Rep - Bayo", "All sales", "By bank account"]
    assert "Region: Lagos Sales" in wb["Summary"]["A3"].value
    assert wb["Summary"]["B6"].value == 1_000_000
    sales = wb["All sales"]
    assert sales.max_row == 5 + 3 + 1                          # header block + rows + total
    assert sales["H9"].value == "=SUM(H6:H8)"


def test_xlsx_empty_period_does_not_break():
    from openpyxl import load_workbook
    r = srs.build_report([], org_name="X", date_from="2026-01-01", date_to="2026-01-01",
                         filters={}, now=NOW)
    wb = load_workbook(io.BytesIO(srs.to_xlsx(r)))
    assert wb["All sales"]["H6"].value == 0


def test_html_wording_and_escaping():
    rows = ROWS + [{**ROWS[0], "customer_name": "<script>x</script>"}]
    r = srs.build_report(rows, org_name="Royal & Rest", date_from="2026-11-22", date_to="2026-11-28",
                         filters={"model": "Ortho"}, now=NOW)
    html = srs.to_html(r)
    assert "22 Nov 2026 – 28 Nov 2026" in html
    assert "Model: Ortho" in html
    assert "Royal &amp; Rest" in html
    assert "<script>" not in html
    assert "By region" in html and "By day" in html and "All sales (4)" in html


def test_pdf_renders():
    assert srs.to_pdf(_report())[:4] == b"%PDF"


def test_fetch_sales_pages_and_applies_filters():
    db = MagicMock()
    q = db.table.return_value.select.return_value
    q.eq.return_value = q
    q.gte.return_value = q
    q.lte.return_value = q
    q.order.return_value = q
    page1 = MagicMock(data=[{"amount": 1}] * srs.PAGE)
    page2 = MagicMock(data=[{"amount": 1}] * 5)
    q.range.return_value.execute.side_effect = [page1, page2]
    rows = srs.fetch_sales(db, "org", "2026-11-22", "2026-11-28",
                           {"region": "Lagos Sales", "rep_name": None, "model": None, "variant": None})
    assert len(rows) == srs.PAGE + 5
    q.eq.assert_any_call("region", "Lagos Sales")
    q.range.assert_any_call(srs.PAGE, 2 * srs.PAGE - 1)


def _org(template="owner"):
    return {"org_id": "org", "roles": {"template": template}}


def test_endpoint_returns_xlsx_and_pdf(monkeypatch):
    from app.routers import growth_config as gc
    monkeypatch.setattr(srs, "fetch_sales", lambda *a, **k: ROWS)
    db = MagicMock()
    db.table.return_value.select.return_value.eq.return_value.maybe_single.return_value.execute.return_value = \
        MagicMock(data={"name": "Royal Rest"})
    kw = dict(date_from="2026-11-22", date_to="2026-11-28", rep_name=None, model=None,
              variant=None, region="Lagos Sales", compare="previous_period", db=db, org=_org())
    x = gc.download_sales_report(format="xlsx", **kw)
    assert x.media_type.endswith("spreadsheetml.sheet")
    assert 'Sales_Report_2026-11-22_to_2026-11-28.xlsx' in x.headers["content-disposition"]
    p = gc.download_sales_report(format="pdf", **kw)
    assert p.body[:4] == b"%PDF"


def test_endpoint_forbids_reps_and_bad_dates():
    from fastapi import HTTPException
    from app.routers import growth_config as gc
    kw = dict(format="pdf", date_from="2026-11-22", date_to="2026-11-28", rep_name=None, model=None,
              variant=None, region=None, compare="none", db=MagicMock())
    with pytest.raises(HTTPException) as e:
        gc.download_sales_report(org=_org("sales_agent"), **kw)
    assert e.value.status_code == 403
    kw["date_from"] = "22/11/2026"
    with pytest.raises(HTTPException) as e:
        gc.download_sales_report(org=_org(), **kw)
    assert e.value.status_code == 422


def _chain_db(data):
    db = MagicMock()
    q = db.table.return_value.select.return_value
    for m in ("eq", "gte", "lte", "order", "range", "limit"):
        getattr(q, m).return_value = q
    q.execute.return_value = MagicMock(data=data, count=len(data))
    return db, q


def test_region_filter_on_list_and_summary():
    from app.routers import growth_config as gc
    db, q = _chain_db([])
    gc.get_direct_sales_summary(date_from=None, date_to=None, rep_name=None, model=None,
                                variant=None, region="Abuja Sales", db=db, org=_org())
    q.eq.assert_any_call("region", "Abuja Sales")
    db, q = _chain_db([])
    gc.list_direct_sales(page=1, page_size=20, date_from=None, date_to=None, rep_name=None,
                         model=None, variant=None, region="Lagos Sales", db=db, org=_org())
    q.eq.assert_any_call("region", "Lagos Sales")


def test_filter_options_include_regions():
    from app.routers import growth_config as gc
    db, _ = _chain_db([{"rep_name": "Ada", "variant": "6x6", "region": "Lagos Sales"},
                       {"rep_name": "Bayo", "variant": None, "region": "Abuja Sales"},
                       {"rep_name": None, "variant": None, "region": None}])
    out = gc.get_direct_sales_filter_options(db=db, org=_org())
    data = out["data"] if isinstance(out, dict) else out.data
    assert data["regions"] == ["Abuja Sales", "Lagos Sales"]


# ── SALES-REPORT-1c: per-region / per-rep details and sizes ──────────────

@pytest.mark.parametrize("model,variant,expected", [
    ("Elite Cool", "Standard king: 6/6 ft.", ("Elite Cool", "Standard king: 6/6 ft.")),
    ("Cloud Mattress - Small Double: 4/6 ft.", "Small Double: 4/6 ft.", ("Cloud Mattress", "Small Double: 4/6 ft.")),
    ("Cloud Mattress - Double 4.5/6ft.", None, ("Cloud Mattress", "Double 4.5/6ft.")),
    ("Cloud 4.5/6", None, ("Cloud", "4.5/6")),
    ("clouds 4 by 6", None, ("clouds", "4 by 6")),
    ("holiday sleep", None, ("holiday sleep", "Size not recorded")),
    ("Black - Royal Rest", None, ("Black - Royal Rest", "Size not recorded")),
    (None, None, ("Not recorded", "Size not recorded")),
])
def test_product_and_size(model, variant, expected):
    assert srs.product_and_size(model, variant) == expected


def test_region_and_rep_details():
    r = _report()
    regions = {d["name"]: d for d in r["region_details"]}
    lagos = regions["Lagos Sales"]
    assert lagos["totals"]["revenue"] == 400_000
    assert lagos["share"] == pytest.approx(40.0)
    assert [x["label"] for x in lagos["reps"]] == ["Ada"]
    assert lagos["products"][0]["product"] == "Ortho" and lagos["products"][0]["size"] == "6x6"
    assert len(lagos["sales"]) == 1 and lagos["sales"][0]["size"] == "6x6"
    reps = {d["name"]: d for d in r["rep_details"]}
    assert set(reps) == {"Ada", "Bayo", "Not recorded"}
    assert "reps" not in reps["Ada"]
    assert r["rep_details"][0]["name"] == "Not recorded"       # biggest first
    assert r["sizes_missing"] == 1


def test_rep_names_kept_as_written():
    rows = [{**ROWS[0], "rep_name": "Cecilia"}, {**ROWS[0], "rep_name": "Cecilia Ajie"}]
    r = srs.build_report(rows, org_name="X", date_from=None, date_to=None, filters={}, now=NOW)
    assert {d["name"] for d in r["rep_details"]} == {"Cecilia", "Cecilia Ajie"}


def test_sheet_name_rules():
    used = set()
    a = srs.sheet_name("Rep", "Maryanne Nwachukwu the second/third", used)
    assert len(a) <= 31 and "/" not in a
    b = srs.sheet_name("Rep", "Maryanne Nwachukwu the second/third", used)
    assert b != a and len(b) <= 31 and b.endswith("(2)")


def test_xlsx_region_tab_has_reps_products_and_sales():
    from openpyxl import load_workbook
    wb = load_workbook(io.BytesIO(srs.to_xlsx(_report())))
    ws = wb["Region - Lagos Sales"]
    values = [[c.value for c in row] for row in ws.iter_rows()]
    flat = [v for row in values for v in row if v is not None]
    assert "Reps" in flat and "Products and sizes" in flat and "Sales (1)" in flat
    assert "Ada" in flat and "6x6" in flat
    assert ws.auto_filter.ref is not None
    rep = wb["Rep - Bayo"]
    flat = [c.value for row in rep.iter_rows() for c in row if c.value is not None]
    assert "Abuja Sales" in flat and "4x6" in flat and "Reps" not in flat
    assert wb["All sales"]["F5"].value == "Size"


def test_pdf_html_has_detail_sections():
    html = srs.to_html(_report())
    assert "Sales by region — details" in html and "Region: Lagos Sales" in html
    assert "Sales by rep — details" in html and "Rep: Bayo" in html
    assert "Products and sizes" in html and "Size not recorded" in html
