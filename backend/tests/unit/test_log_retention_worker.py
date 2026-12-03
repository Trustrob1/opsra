from app.workers import log_retention_worker as w


class _Res:
    def __init__(self, data): self.data = data


class _Rpc:
    def __init__(self, db, fn, args): self.db, self.fn, self.args = db, fn, args
    def execute(self):
        self.db.calls.append((self.fn, self.args))
        r = self.db.results.get(self.fn, [0])
        v = r.pop(0) if len(r) > 1 else r[0]
        if isinstance(v, Exception):
            raise v
        return _Res(v)


class _Db:
    def __init__(self, results): self.results, self.calls = results, []
    def rpc(self, fn, args): return _Rpc(self, fn, args)


def test_purge_loops_until_a_short_batch():
    db = _Db({"purge_old_webhook_logs": [5000, 5000, 120]})
    out = w.purge(db, "purge_old_webhook_logs", batch=5000)
    assert out == {"deleted": 10120, "failed": 0}
    assert len(db.calls) == 3


def test_purge_stops_at_max_batches():
    db = _Db({"purge_old_worker_logs": [5000]})
    out = w.purge(db, "purge_old_worker_logs", batch=5000, max_batches=4)
    assert out["deleted"] == 20000 and len(db.calls) == 4


def test_purge_counts_failure_and_stops():
    db = _Db({"purge_old_webhook_logs": [RuntimeError("boom")]})
    out = w.purge(db, "purge_old_webhook_logs")
    assert out == {"deleted": 0, "failed": 1}


def test_run_covers_both_tables(monkeypatch):
    db = _Db({"purge_old_webhook_logs": [7], "purge_old_worker_logs": [3]})
    logged = []
    monkeypatch.setattr(w, "get_supabase", lambda: db)
    monkeypatch.setattr(w, "write_worker_log", lambda *_a, **k: logged.append(k["worker_name"]))
    out = w.run_log_retention()
    assert out["webhook_request_log"]["deleted"] == 7 and out["worker_run_log"]["deleted"] == 3
    assert len(logged) == 2
