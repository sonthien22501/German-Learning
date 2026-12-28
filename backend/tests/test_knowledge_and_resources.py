from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.db import get_connection, init_db, seed_database
from app.main import app


def _make_client(tmp_path: Path, monkeypatch) -> tuple[TestClient, Path]:
    db_path = tmp_path / "knowledge_deutsch.db"
    monkeypatch.setenv("DEUTSCH_DB_PATH", str(db_path))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    return TestClient(app), db_path


def test_seed_knowledge_and_resources_idempotent(tmp_path: Path) -> None:
    db_path = tmp_path / "seed_idempotent.db"
    init_db(db_path)
    with get_connection(db_path) as conn:
        seed_database(conn)
        seed_database(conn)

        k_total = conn.execute(
            "SELECT COUNT(*) FROM knowledge_items WHERE is_builtin = 1"
        ).fetchone()[0]
        r_total = conn.execute(
            "SELECT COUNT(*) FROM learning_resources WHERE is_builtin = 1"
        ).fetchone()[0]

        k_cats = {
            row["category"]: row["cnt"]
            for row in conn.execute(
                "SELECT category, COUNT(*) AS cnt FROM knowledge_items WHERE is_builtin = 1 GROUP BY category"
            ).fetchall()
        }
        r_cats = {
            row["category"]: row["cnt"]
            for row in conn.execute(
                "SELECT category, COUNT(*) AS cnt FROM learning_resources WHERE is_builtin = 1 GROUP BY category"
            ).fetchall()
        }

        assert k_total == 46
        assert k_cats == {
            "efficiency_tip": 11,
            "grammar_hack": 11,
            "false_friend": 7,
            "fun_fact": 9,
            "culture_note": 8,
        }
        assert r_total == 25
        assert r_cats == {
            "grammar": 7,
            "vocab": 4,
            "dictionary": 5,
            "listening": 6,
            "reading": 2,
            "exam": 1,
        }


def test_knowledge_filtering_and_random_anti_repeat(tmp_path: Path, monkeypatch) -> None:
    client, _ = _make_client(tmp_path, monkeypatch)

    with client:
        r = client.get("/api/knowledge")
        assert r.status_code == 200
        body = r.json()
        assert body["total"] == 46
        assert len(body["items"]) == 46
        assert body["counts_by_category"]["efficiency_tip"] == 11

        r_cat = client.get("/api/knowledge?category=false_friend")
        assert r_cat.status_code == 200
        assert r_cat.json()["total"] == 7
        assert all(i["category"] == "false_friend" for i in r_cat.json()["items"])

        r_search = client.get("/api/knowledge?search=TeKaMoLo")
        assert r_search.status_code == 200
        assert r_search.json()["total"] == 1
        assert r_search.json()["items"][0]["id"] == "hack_tekamolo"

        r_empty_pin = client.get("/api/knowledge?pinned_only=true")
        assert r_empty_pin.status_code == 200
        assert r_empty_pin.json()["total"] == 0

        r_stage = client.get("/api/knowledge?stage=A1.1")
        assert r_stage.status_code == 200
        assert r_stage.json()["total"] >= 1
        assert all(i["stage_code"] in ("ALL", "A1.1") for i in r_stage.json()["items"])

        # Random endpoint anti-repeat when >= 2 match
        r_rand1 = client.get("/api/knowledge/random?category=false_friend")
        assert r_rand1.status_code == 200
        item1 = r_rand1.json()
        for _ in range(10):
            r_rand2 = client.get(
                "/api/knowledge/random",
                params={"category": "false_friend", "exclude_id": item1["id"]},
            )
            assert r_rand2.status_code == 200
            assert r_rand2.json()["id"] != item1["id"]

        # Random endpoint annotates German example nouns
        r_ann = client.get("/api/knowledge/random", params={"category": "grammar_hack"})
        assert r_ann.status_code == 200
        ann_item = r_ann.json()
        assert "annotated_example" in ann_item
        assert isinstance(ann_item["annotated_example"], list)
        assert len(ann_item["annotated_example"]) > 0

        # Empty filter returns 404
        r_404 = client.get("/api/knowledge/random?pinned_only=true")
        assert r_404.status_code == 404


def test_knowledge_personal_note_crud_and_single_item_random(tmp_path: Path, monkeypatch) -> None:
    client, _ = _make_client(tmp_path, monkeypatch)

    with client:
        # Built-in pin allowed, edit/delete forbidden
        r_pin = client.patch("/api/knowledge/ff_bekommen", json={"is_pinned": True})
        assert r_pin.status_code == 200
        assert r_pin.json()["is_pinned"] is True

        # Single matching pinned item with exclude_id still returns that item (not 404)
        r_single = client.get(
            "/api/knowledge/random",
            params={"pinned_only": "true", "exclude_id": "ff_bekommen"},
        )
        assert r_single.status_code == 200
        assert r_single.json()["id"] == "ff_bekommen"

        r_edit_builtin = client.patch("/api/knowledge/ff_bekommen", json={"body_en": "Hacked body"})
        assert r_edit_builtin.status_code == 403

        r_del_builtin = client.delete("/api/knowledge/ff_bekommen")
        assert r_del_builtin.status_code == 403

        # Personal note create -> list -> patch -> delete -> 404
        r_create = client.post(
            "/api/knowledge",
            json={
                "category": "personal_note",
                "stage_code": "A2.1",
                "title_en": "Remember Dativ plural",
                "title_vi": "Nhớ số nhiều Dativ",
                "body_en": "Always add -n to plural nouns in Dativ unless ending in -n/-s.",
                "body_vi": "Luôn thêm -n vào danh từ số nhiều ở Dativ trừ khi kết thúc bằng -n/-s.",
                "example_de": "Ich spiele mit den Kindern.",
                "example_en": "I play with the children.",
                "example_vi": "Tôi chơi với bọn trẻ.",
                "tags": ["dativ", "plural"],
            },
        )
        assert r_create.status_code == 201
        created = r_create.json()
        note_id = created["id"]
        assert created["is_builtin"] is False
        assert created["category"] == "personal_note"
        assert any(t["is_noun"] and t["article"] == "das" for t in created["annotated_example"])

        r_list = client.get("/api/knowledge?category=personal_note")
        assert r_list.status_code == 200
        assert any(i["id"] == note_id for i in r_list.json()["items"])

        r_patch = client.patch(
            f"/api/knowledge/{note_id}",
            json={"title_en": "Dativ plural rule", "is_pinned": True},
        )
        assert r_patch.status_code == 200
        assert r_patch.json()["title_en"] == "Dativ plural rule"
        assert r_patch.json()["is_pinned"] is True

        r_del = client.delete(f"/api/knowledge/{note_id}")
        assert r_del.status_code == 200
        assert r_del.json() == {"deleted": True, "id": note_id}

        r_missing = client.delete(f"/api/knowledge/{note_id}")
        assert r_missing.status_code == 404

        # Validation error on blank title/body or bad category
        assert (
            client.post("/api/knowledge", json={"title_en": "  ", "body_en": "ok"}).status_code
            == 400
        )
        assert (
            client.post(
                "/api/knowledge", json={"title_en": "ok", "body_en": "ok", "category": "bogus"}
            ).status_code
            == 400
        )


def test_resources_crud_security_and_ticker_tip(tmp_path: Path, monkeypatch) -> None:
    client, _ = _make_client(tmp_path, monkeypatch)

    with client:
        r_list = client.get("/api/resources")
        assert r_list.status_code == 200
        data = r_list.json()
        assert data["total"] == 25
        assert len(data["resources"]) == 25

        r_cat = client.get("/api/resources?category=dictionary")
        assert r_cat.status_code == 200
        assert r_cat.json()["total"] == 5

        r_search = client.get("/api/resources?search=Lingolia")
        assert r_search.status_code == 200
        assert r_search.json()["total"] == 1

        # Reject unsafe URL schemes
        for bad_url in (
            "javascript:alert(1)",
            "ftp://example.com",
            "data:text/html,hi",
            "example.com",
        ):
            r_bad = client.post(
                "/api/resources",
                json={
                    "category": "grammar",
                    "title": "Bad Link",
                    "url": bad_url,
                    "description_en": "Should fail.",
                },
            )
            assert r_bad.status_code == 400, f"Expected 400 for {bad_url}"

        # Create valid custom HTTPS resource
        r_create = client.post(
            "/api/resources",
            json={
                "category": "grammar",
                "level_range": "A2-B1",
                "title": "My Custom Grammar Blog",
                "url": "https://example.org/german-grammar",
                "description_en": "Personal notes on adjective endings.",
                "description_vi": "Ghi chú cá nhân về đuôi tính từ.",
                "is_free": True,
            },
        )
        assert r_create.status_code == 201
        custom = r_create.json()
        custom_id = custom["id"]
        assert custom["is_builtin"] is False

        # Reject unsafe URL on PATCH too
        assert (
            client.patch(
                f"/api/resources/{custom_id}", json={"url": "javascript:void(0)"}
            ).status_code
            == 400
        )

        # Built-in bookmark allowed, content edit/delete forbidden
        r_bm = client.patch("/api/resources/res_lingolia", json={"is_bookmarked": True})
        assert r_bm.status_code == 200
        assert r_bm.json()["is_bookmarked"] is True

        r_bm_list = client.get("/api/resources?bookmarked_only=true")
        assert r_bm_list.status_code == 200
        assert any(res["id"] == "res_lingolia" for res in r_bm_list.json()["resources"])

        assert (
            client.patch("/api/resources/res_lingolia", json={"title": "Renamed"}).status_code
            == 403
        )
        assert client.delete("/api/resources/res_lingolia").status_code == 403

        # Delete custom resource succeeds
        r_del = client.delete(f"/api/resources/{custom_id}")
        assert r_del.status_code == 200
        assert r_del.json() == {"deleted": True, "id": custom_id}

        # Daemon ticker preserves all legacy keys and includes non-null tip
        r_ticker = client.get("/api/daemon/ticker")
        assert r_ticker.status_code == 200
        ticker = r_ticker.json()
        for legacy_key in (
            "vocab_id",
            "article",
            "lemma",
            "plural",
            "en",
            "vi",
            "stage",
            "example_de",
            "example_en",
            "example_vi",
        ):
            assert legacy_key in ticker
        assert isinstance(ticker["tip"], dict)
        for tip_key in (
            "id",
            "category",
            "title_en",
            "title_vi",
            "body_en",
            "body_vi",
            "example_de",
        ):
            assert tip_key in ticker["tip"]
