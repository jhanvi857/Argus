"""Database connection and lifecycle manager for Argus."""
import os
import sys
from pathlib import Path
from typing import List, Optional, Dict, Any
import psycopg2
from psycopg2.extras import RealDictCursor, Json
from dotenv import load_dotenv

from .models import (
    Project,
    Company,
    Posting,
    Match,
    Application,
    Snapshot,
    ExperienceLog,
    PrepResource,
    MergedExperienceItem,
)

# Load environment variables
load_dotenv()

DEFAULT_DB_URL = "postgresql://postgres:postgres@localhost:5432/argus"
SCHEMA_PATH = Path(__file__).resolve().parent.parent.parent / "db" / "schema.sql"
SEED_PATH = Path(__file__).resolve().parent.parent.parent / "db" / "seed_projects.sql"


class DatabaseManager:
    """Manages PostgreSQL connection and operations for Argus."""

    def __init__(self, database_url: Optional[str] = None):
        self.database_url = (
            database_url
            or os.getenv("DATABASE_URL")
            or f"postgresql://{os.getenv('POSTGRES_USER', 'postgres')}:{os.getenv('POSTGRES_PASSWORD', 'postgres')}@{os.getenv('POSTGRES_HOST', 'localhost')}:{os.getenv('POSTGRES_PORT', '5432')}/{os.getenv('POSTGRES_DB', 'argus')}"
        )

    def get_connection(self):
        """Creates and returns a connection to PostgreSQL (resilient to Neon serverless cold-starts)."""
        timeout = int(os.getenv("PGCONNECT_TIMEOUT", "10"))
        return psycopg2.connect(self.database_url, connect_timeout=timeout)

    def init_schema(self, schema_file: Optional[Path] = None) -> bool:
        """Executes the DDL schema file to create all tables and indexes."""
        file_path = schema_file or SCHEMA_PATH
        if not file_path.exists():
            raise FileNotFoundError(f"Schema file not found at {file_path}")

        sql = file_path.read_text(encoding="utf-8")
        with self.get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(sql)
                cur.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS preferences JSONB DEFAULT '{}';")
                cur.execute("ALTER TABLE applications ADD COLUMN IF NOT EXISTS resume_version_id INTEGER REFERENCES resume_versions(id) ON DELETE RESTRICT;")
                cur.execute("ALTER TABLE applications ADD COLUMN IF NOT EXISTS applied_at TIMESTAMPTZ;")
                cur.execute("ALTER TABLE applications ADD COLUMN IF NOT EXISTS ats_score_at_apply INTEGER;")
                cur.execute("ALTER TABLE snapshots ADD COLUMN IF NOT EXISTS payload_hash VARCHAR(64);")
                cur.execute("""
                    CREATE TABLE IF NOT EXISTS company_run_health (
                        id SERIAL PRIMARY KEY,
                        company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
                        ran_at TIMESTAMPTZ DEFAULT NOW(),
                        status VARCHAR(50) NOT NULL,
                        jobs_fetched INTEGER NOT NULL DEFAULT 0,
                        error TEXT,
                        duration NUMERIC(8, 2)
                    );
                """)
                cur.execute("CREATE INDEX IF NOT EXISTS idx_snapshots_payload_hash ON snapshots(company_id, payload_hash);")
                cur.execute("CREATE INDEX IF NOT EXISTS idx_company_run_health_company_ran_at ON company_run_health(company_id, ran_at DESC);")
            conn.commit()
        return True

    def seed_projects(self, seed_file: Optional[Path] = None) -> int:
        """Executes seed_projects.sql to insert or update candidate projects."""
        file_path = seed_file or SEED_PATH
        if not file_path.exists():
            raise FileNotFoundError(f"Seed file not found at {file_path}")

        sql = file_path.read_text(encoding="utf-8")
        with self.get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(sql)
                cur.execute("SELECT COUNT(*) FROM projects;")
                count = cur.fetchone()[0]
            conn.commit()
        return count

    def get_all_projects(self) -> List[Project]:
        """Retrieves all candidate projects from the database."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SELECT * FROM projects ORDER BY id;")
                rows = cur.fetchall()
                return [Project(**dict(r)) for r in rows]

    def get_project_by_id(self, project_id: str) -> Optional[Project]:
        """Retrieves a single project by its slug ID."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SELECT * FROM projects WHERE id = %s;", (project_id,))
                row = cur.fetchone()
                return Project(**dict(row)) if row else None

    def get_valid_project_ids(self) -> List[str]:
        """Returns the fixed list of all valid project IDs (hallucination guardrail)."""
        with self.get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT id FROM projects ORDER BY id;")
                return [r[0] for r in cur.fetchall()]

    def sync_companies_from_config(self, config_path: Optional[Path] = None) -> int:
        """Syncs target companies from YAML configuration into the companies table."""
        from src.config.companies import load_companies_config
        catalog = load_companies_config(config_path)
        companies = catalog.get_all_companies()
        if not companies:
            return 0

        with self.get_connection() as conn:
            with conn.cursor() as cur:
                for comp in companies:
                    cur.execute(
                        """
                        INSERT INTO companies (name, ats_type, ats_url, careers_page_url, updated_at)
                        VALUES (%s, %s, %s, %s, NOW())
                        ON CONFLICT (name) DO UPDATE
                        SET ats_type = EXCLUDED.ats_type,
                            ats_url = COALESCE(EXCLUDED.ats_url, companies.ats_url),
                            careers_page_url = EXCLUDED.careers_page_url,
                            updated_at = NOW();
                        """,
                        (comp.name, comp.ats_type, comp.ats_url, comp.careers_page_url),
                    )
                cur.execute("SELECT COUNT(*) FROM companies;")
                count = cur.fetchone()[0]
            conn.commit()
        return count

    def get_all_companies(self) -> List[Company]:
        """Retrieves all monitored companies from the database."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SELECT * FROM companies ORDER BY name;")
                rows = cur.fetchall()
                return [Company(**dict(r)) for r in rows]

    def get_company_by_name(self, name: str) -> Optional[Company]:
        """Retrieves a single company by name."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SELECT * FROM companies WHERE LOWER(name) = LOWER(%s);", (name.strip(),))
                row = cur.fetchone()
                return Company(**dict(row)) if row else None

    def get_company_by_id(self, company_id: int) -> Optional[Company]:
        """Retrieves a single company by database ID."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SELECT * FROM companies WHERE id = %s;", (company_id,))
                row = cur.fetchone()
                return Company(**dict(row)) if row else None

    @staticmethod
    def compute_normalized_payload_hash(
        extracted_postings: Optional[List[Any]] = None,
        raw_payload: Optional[Dict[str, Any]] = None,
    ) -> str:
        """Computes SHA256 of sorted (external_id, title, url) to avoid volatile timestamps/ordering."""
        import hashlib
        import json

        items = []
        if extracted_postings:
            for p in extracted_postings:
                ext_id = str(getattr(p, "external_id", "") or "").strip()
                title = str(getattr(p, "title", "") or "").strip().lower()
                url = str(getattr(p, "url", "") or "").strip()
                items.append((ext_id, title, url))
            items.sort()
        elif isinstance(raw_payload, dict):
            job_list = (
                raw_payload.get("data", {}).get("positions")
                if isinstance(raw_payload.get("data"), dict)
                else None
            )
            if job_list is None:
                job_list = (
                    raw_payload.get("positions")
                    or raw_payload.get("jobPostings")
                    or raw_payload.get("jobs")
                    or []
                )
            if isinstance(job_list, list) and job_list:
                for j in job_list:
                    if isinstance(j, dict):
                        ext_id = str(j.get("id") or j.get("external_id") or j.get("externalPath") or j.get("position_id") or "").strip()
                        title = str(j.get("title") or j.get("name") or "").strip().lower()
                        url = str(j.get("url") or j.get("canonicalPositionUrl") or j.get("positionUrl") or "").strip()
                        items.append((ext_id, title, url))
                items.sort()
            else:
                items = [(str(raw_payload.get("status", "")), str(raw_payload.get("company", "")), "")]
        encoded = json.dumps(items, sort_keys=True).encode("utf-8")
        return hashlib.sha256(encoded).hexdigest()

    def create_snapshot(
        self,
        company_id: int,
        raw_payload: Dict[str, Any],
        extracted_postings: Optional[List[Any]] = None,
    ) -> int:
        """Stores a raw scrape payload snapshot for a company with normalized deduplication."""
        payload_hash = self.compute_normalized_payload_hash(
            extracted_postings=extracted_postings, raw_payload=raw_payload
        )
        with self.get_connection() as conn:
            with conn.cursor() as cur:
                # Check latest snapshot for this company
                cur.execute(
                    """
                    SELECT id, payload_hash FROM snapshots
                    WHERE company_id = %s
                    ORDER BY fetched_at DESC, id DESC
                    LIMIT 1;
                    """,
                    (company_id,),
                )
                latest = cur.fetchone()
                if latest and latest[1] == payload_hash:
                    # Skip duplicate insert
                    return latest[0]

                # Insert new snapshot with payload_hash
                cur.execute(
                    """
                    INSERT INTO snapshots (company_id, raw_payload, fetched_at, payload_hash)
                    VALUES (%s, %s, NOW(), %s)
                    RETURNING id;
                    """,
                    (company_id, Json(raw_payload), payload_hash),
                )
                snapshot_id = cur.fetchone()[0]

                # Keep only latest 2 snapshots for this company
                cur.execute(
                    """
                    DELETE FROM snapshots
                    WHERE company_id = %s
                      AND id NOT IN (
                          SELECT id FROM snapshots
                          WHERE company_id = %s
                          ORDER BY fetched_at DESC, id DESC
                          LIMIT 2
                      );
                    """,
                    (company_id, company_id),
                )
            conn.commit()
        return snapshot_id

    def get_latest_snapshot(self, company_id: int) -> Optional[Snapshot]:
        """Retrieves the most recent snapshot for a company."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    "SELECT * FROM snapshots WHERE company_id = %s ORDER BY fetched_at DESC LIMIT 1;",
                    (company_id,),
                )
                row = cur.fetchone()
                return Snapshot(**dict(row)) if row else None

    def get_postings_for_company(self, company_id: int) -> List[Posting]:
        """Retrieves all stored postings for a company."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    "SELECT * FROM postings WHERE company_id = %s ORDER BY first_seen_at DESC;",
                    (company_id,),
                )
                rows = cur.fetchall()
                return [Posting(**dict(r)) for r in rows]

    def insert_new_postings(
        self, company_id: int, postings: List[Any], relevant_flags: Optional[List[bool]] = None
    ) -> List[int]:
        """Inserts genuinely new postings into the postings table."""
        if not postings:
            return []

        inserted_ids: List[int] = []
        with self.get_connection() as conn:
            with conn.cursor() as cur:
                for idx, p in enumerate(postings):
                    raw_json = getattr(p, "raw_json", None) or {}
                    rel = None
                    if relevant_flags is not None and idx < len(relevant_flags):
                        rel = relevant_flags[idx]
                    elif hasattr(p, "relevant") and p.relevant is not None:
                        rel = p.relevant

                    cur.execute(
                        """
                        INSERT INTO postings (
                            company_id, external_id, title, team, deadline, url,
                            raw_json, status, relevant, notified_at, first_seen_at, last_seen_at
                        )
                        VALUES (%s, %s, %s, %s, %s, %s, %s, 'new', %s, NULL, NOW(), NOW())
                        ON CONFLICT (company_id, external_id) DO NOTHING
                        RETURNING id;
                        """,
                        (
                            company_id,
                            p.external_id,
                            p.title,
                            p.team,
                            p.deadline,
                            p.url,
                            Json(raw_json),
                            rel,
                        ),
                    )
                    row = cur.fetchone()
                    if row:
                        inserted_ids.append(row[0])
            conn.commit()
        return inserted_ids

    def update_postings_last_seen(self, company_id: int, external_ids: List[str]) -> None:
        """Updates last_seen_at timestamp for a batch of existing postings."""
        if not external_ids:
            return

        with self.get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE postings
                    SET last_seen_at = NOW(),
                        updated_at = NOW()
                    WHERE company_id = %s AND external_id = ANY(%s);
                    """,
                    (company_id, external_ids),
                )
            conn.commit()

    def update_posting(self, company_id: int, posting: Any) -> None:
        """Updates title, team, url, and raw_json for an updated posting."""
        raw_json = getattr(posting, "raw_json", None) or {}
        with self.get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE postings
                    SET title = %s,
                        team = %s,
                        url = %s,
                        deadline = %s,
                        raw_json = %s,
                        last_seen_at = NOW(),
                        updated_at = NOW()
                    WHERE company_id = %s AND external_id = %s;
                    """,
                    (
                        posting.title,
                        posting.team,
                        posting.url,
                        posting.deadline,
                        Json(raw_json),
                        company_id,
                        posting.external_id,
                    ),
                )
            conn.commit()

    def mark_postings_closed(self, company_id: int, external_ids: List[str]) -> int:
        """Marks postings as closed when removed from latest ATS scrape."""
        if not external_ids:
            return 0

        with self.get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE postings
                    SET status = 'closed',
                        updated_at = NOW()
                    WHERE company_id = %s 
                      AND external_id = ANY(%s)
                      AND status IN ('new', 'reviewed');
                    """,
                    (company_id, external_ids),
                )
                affected = cur.rowcount
            conn.commit()
        return affected

    def update_company_last_checked(self, company_id: int) -> None:
        """Updates last_checked_at timestamp for a company."""
        with self.get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE companies SET last_checked_at = NOW(), updated_at = NOW() WHERE id = %s;",
                    (company_id,),
                )
            conn.commit()

    def find_similar_postings(
        self, company_id: int, days: int = 30
    ) -> List[Posting]:
        """Retrieves recent postings for a company within a time window.

        Used by the dedupe node in the ingestion LangGraph to fuzzy-match
        new posting titles against existing ones, catching the "same req
        reworded" problem that exact external_id dedup can't solve.

        Args:
            company_id: Target company database ID.
            days: Lookback window in days (default 30).

        Returns:
            List of Posting records within the time window.
        """
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """
                    SELECT * FROM postings
                    WHERE company_id = %s
                      AND first_seen_at >= NOW() - INTERVAL '%s days'
                      AND status != 'closed'
                    ORDER BY first_seen_at DESC;
                    """,
                    (company_id, days),
                )
                rows = cur.fetchall()
                return [Posting(**dict(r)) for r in rows]


    def get_unnotified_relevant_postings(
        self, limit: Optional[int] = None, preferences: Optional[Dict[str, Any]] = None
    ) -> List[Dict[str, Any]]:
        """Retrieves all relevant, unnotified postings joined with company details, optionally filtered by user preferences."""
        from src.classifier.relevance import RelevanceClassifier

        query = """
            SELECT 
                p.id,
                p.company_id,
                p.external_id,
                p.title,
                p.team,
                p.deadline,
                p.url,
                p.first_seen_at,
                p.last_seen_at,
                p.raw_json,
                p.status,
                p.relevant,
                p.notified_at,
                c.name AS company_name,
                c.ats_type,
                c.careers_page_url
            FROM postings p
            JOIN companies c ON p.company_id = c.id
            WHERE p.relevant = TRUE 
              AND p.notified_at IS NULL 
              AND p.status != 'closed'
            ORDER BY p.first_seen_at ASC
        """
        params = []
        if limit and limit > 0 and not preferences:
            query += " LIMIT %s"
            params.append(limit)

        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(query, params)
                rows = cur.fetchall()
                results = [dict(r) for r in rows]

        if not preferences:
            return results

        # Filter strictly by candidate preferences
        role_level = str(preferences.get("role_level") or "all")
        target_locations = preferences.get("locations") if isinstance(preferences.get("locations"), list) else None
        target_company_ids = set(preferences.get("target_company_ids") or [])

        filtered = []
        for p in results:
            if target_company_ids and p["company_id"] not in target_company_ids:
                continue

            raw = p.get("raw_json") or {}
            raw_loc = raw.get("location")
            if isinstance(raw_loc, dict):
                loc_str = raw_loc.get("name") or ""
            elif isinstance(raw_loc, str):
                loc_str = raw_loc
            else:
                loc_str = ""

            res = RelevanceClassifier.classify(
                title=p.get("title") or "",
                team=p.get("team"),
                location=loc_str,
                role_level=role_level,
                target_locations=target_locations if target_locations else None,
            )
            if res.relevant:
                filtered.append(p)
                if limit and len(filtered) >= limit:
                    break

        return filtered

    def get_pending_notifications(
        self, limit: Optional[int] = None, preferences: Optional[Dict[str, Any]] = None
    ) -> List[Dict[str, Any]]:
        """Retrieves unnotified relevant postings, optionally filtered by user preferences."""
        return self.get_unnotified_relevant_postings(limit=limit, preferences=preferences)

    def mark_postings_notified(self, posting_ids: List[int]) -> int:
        """Marks a batch of posting IDs as notified (setting notified_at = NOW())."""
        if not posting_ids:
            return 0

        with self.get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE postings
                    SET notified_at = NOW(),
                        updated_at = NOW()
                    WHERE id = ANY(%s) AND notified_at IS NULL;
                    """,
                    (posting_ids,),
                )
                affected = cur.rowcount
            conn.commit()
        return affected

    def claim_and_mark_unnotified_postings(
        self,
        limit: Optional[int] = None,
        preferences: Optional[Dict[str, Any]] = None,
        posting_ids: Optional[List[int]] = None,
    ) -> List[Dict[str, Any]]:
        """Atomically fetches and marks unnotified relevant postings in a single transaction.

        Guarantees zero duplicates across concurrent or scheduled runs by locking rows
        (FOR UPDATE OF p SKIP LOCKED) and updating notified_at = NOW() in the same transaction.
        """
        from src.classifier.relevance import RelevanceClassifier

        query = """
            SELECT 
                p.id,
                p.company_id,
                p.external_id,
                p.title,
                p.team,
                p.deadline,
                p.url,
                p.first_seen_at,
                p.last_seen_at,
                p.raw_json,
                p.status,
                p.relevant,
                p.notified_at,
                c.name AS company_name,
                c.ats_type,
                c.careers_page_url
            FROM postings p
            JOIN companies c ON p.company_id = c.id
            WHERE p.relevant = TRUE 
              AND p.notified_at IS NULL 
              AND p.status != 'closed'
        """
        params: List[Any] = []
        if posting_ids:
            query += " AND p.id = ANY(%s)"
            params.append(posting_ids)

        query += " ORDER BY p.first_seen_at ASC FOR UPDATE OF p SKIP LOCKED;"

        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(query, params)
                rows = cur.fetchall()
                results = [dict(r) for r in rows]

                if not results:
                    return []

                if preferences:
                    role_level = str(preferences.get("role_level") or "all")
                    target_locations = preferences.get("locations") if isinstance(preferences.get("locations"), list) else None
                    target_company_ids = set(preferences.get("target_company_ids") or [])

                    filtered = []
                    for p in results:
                        if target_company_ids and p["company_id"] not in target_company_ids:
                            continue

                        raw = p.get("raw_json") or {}
                        raw_loc = raw.get("location")
                        if isinstance(raw_loc, dict):
                            loc_str = raw_loc.get("name") or ""
                        elif isinstance(raw_loc, str):
                            loc_str = raw_loc
                        else:
                            loc_str = ""

                        res = RelevanceClassifier.classify(
                            title=p.get("title") or "",
                            team=p.get("team"),
                            location=loc_str,
                            role_level=role_level,
                            target_locations=target_locations if target_locations else None,
                        )
                        if res.relevant:
                            filtered.append(p)
                            if limit and len(filtered) >= limit:
                                break
                    selected = filtered
                else:
                    selected = results[:limit] if limit else results

                if not selected:
                    return []

                selected_ids = [p["id"] for p in selected]
                cur.execute(
                    """
                    UPDATE postings
                    SET notified_at = NOW(),
                        updated_at = NOW()
                    WHERE id = ANY(%s);
                    """,
                    (selected_ids,),
                )
            conn.commit()

        return selected

    def unmark_postings_notified(self, posting_ids: List[int]) -> int:
        """Rolls back the notified status of postings (sets notified_at = NULL) if email dispatch fails."""
        if not posting_ids:
            return 0

        with self.get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE postings
                    SET notified_at = NULL,
                        updated_at = NOW()
                    WHERE id = ANY(%s);
                    """,
                    (posting_ids,),
                )
                affected = cur.rowcount
            conn.commit()
        return affected

    def get_notification_stats(self) -> Dict[str, int]:
        """Returns aggregate metrics on postings, relevance, and notification status."""
        with self.get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT 
                        COUNT(*) AS total_postings,
                        COUNT(*) FILTER (WHERE relevant = TRUE) AS relevant_postings,
                        COUNT(*) FILTER (WHERE relevant = TRUE AND notified_at IS NOT NULL) AS notified_postings,
                        COUNT(*) FILTER (WHERE relevant = TRUE AND notified_at IS NULL AND status != 'closed') AS pending_notifications
                    FROM postings;
                    """
                )
                row = cur.fetchone()
                return {
                    "total_postings": row[0] or 0,
                    "relevant_postings": row[1] or 0,
                    "notified_postings": row[2] or 0,
                    "pending_notifications": row[3] or 0,
                }

    def get_posting_by_id(self, posting_id: int) -> Optional[Posting]:
        """Retrieves a single posting by its primary key ID."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SELECT * FROM postings WHERE id = %s;", (posting_id,))
                row = cur.fetchone()
                return Posting(**dict(row)) if row else None

    def save_match(
        self,
        posting_id: int,
        recommended_project_ids: List[str],
        rationale: str,
        suggested_keywords: Optional[List[str]] = None,
    ) -> int:
        """Stores a portfolio match result for a posting into the matches table."""
        keywords = suggested_keywords or []
        with self.get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO matches (posting_id, recommended_project_ids, rationale, suggested_keywords, created_at)
                    VALUES (%s, %s, %s, %s, NOW())
                    RETURNING id;
                    """,
                    (posting_id, recommended_project_ids, rationale, keywords),
                )
                match_id = cur.fetchone()[0]
            conn.commit()
        return match_id

    def get_match_by_posting_id(self, posting_id: int) -> Optional[Match]:
        """Retrieves the latest portfolio match result for a posting."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    "SELECT * FROM matches WHERE posting_id = %s ORDER BY created_at DESC LIMIT 1;",
                    (posting_id,),
                )
                row = cur.fetchone()
                return Match(**dict(row)) if row else None

    def update_posting_status(self, posting_id: int, status: str) -> None:
        """Updates the status of a posting (e.g. reviewed, applied, ignored, closed)."""
        with self.get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE postings SET status = %s, updated_at = NOW() WHERE id = %s;",
                    (status, posting_id),
                )
            conn.commit()

    def update_application_status(
        self,
        posting_id: int,
        stage: str,
        notes: Optional[str] = None,
        oa_date: Optional[str] = None,
        referral_status: Optional[str] = "none",
        resume_version: Optional[str] = None,
        resume_version_id: Optional[int] = None,
        ats_score_at_apply: Optional[int] = None,
        applied_at: Optional[str] = None,
        backfill: bool = False,
    ) -> Dict[str, Any]:
        """Upserts an application tracking record with immutable resume pinning.

        Immutability guarantees:
        - When an application is in applied/interview stages, once a resume_version_id is pinned,
          future updates (notes, stage, dates) preserve the original resume_version_id, applied_at,
          and ats_score_at_apply unless backfill=True.
        - Backfilling is allowed for historical unpinned records.
        """
        clean_stage = stage.lower()
        clean_referral = (referral_status or "none").lower()
        is_applied_stage = clean_stage in (
            "applied", "oa", "phone_screen", "technical_interview", "onsite", "offer"
        )

        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                # Check for existing record
                cur.execute("SELECT * FROM applications WHERE posting_id = %s;", (posting_id,))
                existing = cur.fetchone()

                # Sync label from resume_versions table if ID provided
                version_label = resume_version
                if resume_version_id and not version_label:
                    cur.execute("SELECT label, file_name FROM resume_versions WHERE id = %s;", (resume_version_id,))
                    rv = cur.fetchone()
                    if rv:
                        version_label = rv.get("label") or rv.get("file_name")

                if existing:
                    # Immutability: preserve existing pinned version unless backfill=True
                    existing_pinned_id = existing.get("resume_version_id")
                    if existing_pinned_id is not None and not backfill:
                        final_resume_id = existing_pinned_id
                        final_applied_at = existing.get("applied_at")
                        final_ats_score = existing.get("ats_score_at_apply")
                        final_resume_label = existing.get("resume_version")
                    else:
                        final_resume_id = resume_version_id if resume_version_id is not None else existing.get("resume_version_id")
                        final_applied_at = applied_at or existing.get("applied_at")
                        final_ats_score = ats_score_at_apply if ats_score_at_apply is not None else existing.get("ats_score_at_apply")
                        final_resume_label = version_label or existing.get("resume_version")

                    cur.execute(
                        """
                        UPDATE applications
                        SET stage = %s,
                            notes = COALESCE(%s, applications.notes),
                            oa_date = COALESCE(%s, applications.oa_date),
                            referral_status = COALESCE(%s, applications.referral_status),
                            resume_version = %s,
                            resume_version_id = %s,
                            applied_at = COALESCE(applications.applied_at, CASE WHEN %s THEN NOW() ELSE NULL END),
                            ats_score_at_apply = %s,
                            updated_at = NOW()
                        WHERE posting_id = %s
                        RETURNING id, posting_id, stage, notes, oa_date, referral_status, 
                                  resume_version, resume_version_id, applied_at, ats_score_at_apply, updated_at;
                        """,
                        (
                            clean_stage,
                            notes,
                            oa_date if oa_date else None,
                            clean_referral,
                            final_resume_label,
                            final_resume_id,
                            is_applied_stage,
                            final_ats_score,
                            posting_id,
                        ),
                    )
                else:
                    cur.execute(
                        """
                        INSERT INTO applications (
                            posting_id, stage, notes, oa_date, referral_status, 
                            resume_version, resume_version_id, applied_at, ats_score_at_apply, updated_at
                        )
                        VALUES (
                            %s, %s, %s, %s, %s, %s, %s, 
                            CASE WHEN %s THEN NOW() ELSE NULL END, 
                            %s, NOW()
                        )
                        RETURNING id, posting_id, stage, notes, oa_date, referral_status, 
                                  resume_version, resume_version_id, applied_at, ats_score_at_apply, updated_at;
                        """,
                        (
                            posting_id,
                            clean_stage,
                            notes,
                            oa_date if oa_date else None,
                            clean_referral,
                            version_label,
                            resume_version_id,
                            is_applied_stage,
                            ats_score_at_apply,
                        ),
                    )

                row = cur.fetchone()
                if is_applied_stage:
                    cur.execute("UPDATE postings SET status = 'applied', updated_at = NOW() WHERE id = %s;", (posting_id,))
                elif clean_stage in ("rejected", "withdrawn"):
                    cur.execute("UPDATE postings SET status = 'closed', updated_at = NOW() WHERE id = %s;", (posting_id,))
            conn.commit()

        item = dict(row) if row else {}
        if item.get("oa_date"):
            item["oa_date"] = str(item["oa_date"])
        if item.get("applied_at"):
            item["applied_at"] = str(item["applied_at"])
        if item.get("updated_at"):
            item["updated_at"] = str(item["updated_at"])
        return item

    def create_user(self, name: str, email: str) -> Dict[str, Any]:
        """Inserts or activates a verified user in the users table after successful OTP verification."""
        clean_email = email.strip().lower()
        clean_name = name.strip()
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """
                    INSERT INTO users (name, email, is_active, created_at, updated_at)
                    VALUES (%s, %s, TRUE, NOW(), NOW())
                    ON CONFLICT (email) DO UPDATE
                    SET name = EXCLUDED.name,
                        is_active = TRUE,
                        updated_at = NOW()
                    RETURNING id, name, email, is_active, created_at;
                    """,
                    (clean_name, clean_email),
                )
                row = cur.fetchone()
            conn.commit()
        return dict(row)

    def get_user_by_email(self, email: str) -> Optional[Dict[str, Any]]:
        """Retrieves a user from the database by email address."""
        clean_email = email.strip().lower()
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    "SELECT id, name, email, is_active, preferences, created_at FROM users WHERE LOWER(email) = %s AND is_active = TRUE;",
                    (clean_email,),
                )
                row = cur.fetchone()
                return dict(row) if row else None

    def get_all_users(self) -> List[Dict[str, Any]]:
        """Retrieves all registered and active users."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SELECT id, name, email, is_active, preferences, created_at FROM users WHERE is_active = TRUE ORDER BY id;")
                rows = cur.fetchall()
                return [dict(r) for r in rows]

    def get_user_preferences(self, user_id_or_email: Any) -> Dict[str, Any]:
        """Retrieves preferences for a specific user ID or email."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                if isinstance(user_id_or_email, int) or (isinstance(user_id_or_email, str) and user_id_or_email.isdigit()):
                    cur.execute("SELECT preferences FROM users WHERE id = %s;", (int(user_id_or_email),))
                else:
                    cur.execute("SELECT preferences FROM users WHERE LOWER(email) = %s;", (str(user_id_or_email).strip().lower(),))
                row = cur.fetchone()
                if row and row.get("preferences"):
                    return dict(row["preferences"])
        return {
            "role_level": "all",
            "locations": [],
            "preferred_roles": [],
            "focus_areas": [],
            "target_company_ids": [],
            "email_notifications_enabled": True,
        }

    def save_user_preferences(self, user_id_or_email: Any, preferences: Dict[str, Any]) -> Dict[str, Any]:
        """Saves or updates preferences JSONB for a user."""
        pref_json = Json(preferences)
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                if isinstance(user_id_or_email, int) or (isinstance(user_id_or_email, str) and user_id_or_email.isdigit()):
                    cur.execute(
                        "UPDATE users SET preferences = %s, updated_at = NOW() WHERE id = %s RETURNING id, email, preferences;",
                        (pref_json, int(user_id_or_email)),
                    )
                else:
                    clean_email = str(user_id_or_email).strip().lower()
                    cur.execute(
                        """
                        INSERT INTO users (name, email, preferences, is_active, created_at, updated_at)
                        VALUES ('Candidate', %s, %s, TRUE, NOW(), NOW())
                        ON CONFLICT (email) DO UPDATE
                        SET preferences = EXCLUDED.preferences, updated_at = NOW()
                        RETURNING id, email, preferences;
                        """,
                        (clean_email, pref_json),
                    )
                row = cur.fetchone()
            conn.commit()
            if row:
                return dict(row.get("preferences") or {})
        return preferences

    def reclassify_all_postings(self, preferences: Optional[Dict[str, Any]] = None) -> Dict[str, int]:
        """Re-evaluates the relevance of all active postings in the database against specified or active preferences."""
        from src.classifier.relevance import RelevanceClassifier
        from src.config.companies import load_companies_config

        if not preferences:
            preferences = self.get_active_preferences()

        role_level = str(preferences.get("role_level") or "all")
        target_locations = preferences.get("locations") if isinstance(preferences.get("locations"), list) else None
        target_company_ids = set(preferences.get("target_company_ids") or [])

        catalog = load_companies_config()
        all_companies = self.get_all_companies()
        company_filters = {}
        for c in all_companies:
            cfg = catalog.get_company_by_name(c.name)
            company_filters[c.id] = cfg.role_filter if cfg else []

        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SELECT id, company_id, title, team, raw_json FROM postings WHERE status != 'closed';")
                rows = cur.fetchall()

                relevant_ids = []
                irrelevant_ids = []

                for r in rows:
                    comp_id = r["company_id"]
                    if target_company_ids and comp_id not in target_company_ids:
                        irrelevant_ids.append(r["id"])
                        continue

                    raw = r.get("raw_json") or {}
                    raw_loc = raw.get("location")
                    if isinstance(raw_loc, dict):
                        loc_str = raw_loc.get("name") or ""
                    elif isinstance(raw_loc, str):
                        loc_str = raw_loc
                    else:
                        loc_str = ""

                    res = RelevanceClassifier.classify(
                        title=r["title"] or "",
                        team=r.get("team"),
                        location=loc_str,
                        role_filter=company_filters.get(comp_id, []),
                        role_level=role_level,
                        target_locations=target_locations if target_locations else None,
                    )
                    if res.relevant:
                        relevant_ids.append(r["id"])
                    else:
                        irrelevant_ids.append(r["id"])

                if relevant_ids:
                    cur.execute("UPDATE postings SET relevant = TRUE, updated_at = NOW() WHERE id = ANY(%s);", (relevant_ids,))
                if irrelevant_ids:
                    cur.execute("UPDATE postings SET relevant = FALSE, updated_at = NOW() WHERE id = ANY(%s);", (irrelevant_ids,))
            conn.commit()

        return {"relevant": len(relevant_ids), "irrelevant": len(irrelevant_ids)}

    def get_active_preferences(self) -> Dict[str, Any]:
        """Returns the primary active candidate's preferences for ingestion and notification filtering."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SELECT preferences FROM users WHERE is_active = TRUE AND preferences IS NOT NULL ORDER BY id LIMIT 1;")
                row = cur.fetchone()
                if row and row.get("preferences"):
                    return dict(row["preferences"])
        return {
            "role_level": "all",
            "locations": [],
            "preferred_roles": [],
            "focus_areas": [],
            "target_company_ids": [],
            "email_notifications_enabled": True,
        }

    def get_pending_by_company(self, company: Optional[str] = None) -> List[Dict[str, Any]]:
        """Retrieves pending postings and in-flight applications for a company or all companies.

        Answers questions like 'what's pending for Goldman Sachs' directly from the database.
        """
        query = """
            SELECT 
                p.id AS posting_id,
                c.name AS company_name,
                p.title,
                p.team,
                p.url,
                p.status AS posting_status,
                p.relevant,
                p.first_seen_at,
                a.id AS application_id,
                a.stage AS application_stage,
                a.oa_date,
                a.referral_status,
                a.resume_version,
                a.notes
            FROM postings p
            JOIN companies c ON p.company_id = c.id
            LEFT JOIN applications a ON p.id = a.posting_id
            WHERE (p.status IN ('new', 'reviewed') OR (a.stage IS NOT NULL AND a.stage NOT IN ('rejected', 'offer_accepted', 'withdrawn')))
        """
        params = []
        if company:
            query += " AND LOWER(c.name) LIKE LOWER(%s)"
            params.append(f"%{company.strip()}%")
        query += " ORDER BY p.first_seen_at DESC LIMIT 50;"

        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(query, params)
                return [dict(r) for r in cur.fetchall()]

    def get_recent_postings(self, days: int = 7, company: Optional[str] = None) -> List[Dict[str, Any]]:
        """Retrieves genuine postings detected within the last N days."""
        query = """
            SELECT 
                p.id AS posting_id,
                c.name AS company_name,
                p.title,
                p.team,
                p.url,
                p.status,
                p.relevant,
                p.first_seen_at,
                p.last_seen_at
            FROM postings p
            JOIN companies c ON p.company_id = c.id
            WHERE p.first_seen_at >= NOW() - INTERVAL '%s day'
        """
        params = [days]
        if company:
            query += " AND LOWER(c.name) LIKE LOWER(%s)"
            params.append(f"%{company.strip()}%")
        query += " ORDER BY p.first_seen_at DESC LIMIT 100;"

        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(query, params)
                return [dict(r) for r in cur.fetchall()]

    def get_application_by_posting_id(self, posting_id: int) -> Optional[Dict[str, Any]]:
        """Retrieves tracking information for an applied posting."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SELECT * FROM applications WHERE posting_id = %s;", (posting_id,))
                row = cur.fetchone()
                return dict(row) if row else None

    # =========================================================================
    # Experience Logs & Community Knowledge Sharing
    # =========================================================================

    def save_experience_log(
        self,
        company_id: int,
        stage: str,
        posting_id: Optional[int] = None,
        application_id: Optional[int] = None,
        author_user_id: Optional[int] = None,
        technical_questions: Optional[str] = None,
        takeaways: Optional[str] = None,
        offer_details: Optional[str] = None,
        oa_date: Optional[str] = None,
        interview_date: Optional[str] = None,
        interview_round: Optional[str] = None,
        visibility: str = "private",
        author_display_mode: str = "named",
        confidentiality_ack: bool = False,
        log_id: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Creates or updates an interview experience log with consent & privacy controls."""
        if visibility == "shared" and not confidentiality_ack:
            raise ValueError("Sharing with community requires confidentiality acknowledgment (NDA confirmation).")

        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                # Determine verified_applicant flag based on application existence
                verified_applicant = False
                app_id = application_id
                if not app_id and posting_id:
                    cur.execute("SELECT id FROM applications WHERE posting_id = %s;", (posting_id,))
                    app_row = cur.fetchone()
                    if app_row:
                        app_id = app_row["id"]
                        verified_applicant = True
                elif app_id:
                    verified_applicant = True

                if log_id:
                    cur.execute(
                        """
                        UPDATE experience_logs
                        SET company_id = %s,
                            posting_id = %s,
                            application_id = %s,
                            stage = %s,
                            technical_questions = %s,
                            takeaways = %s,
                            offer_details = %s,
                            oa_date = %s,
                            interview_date = %s,
                            interview_round = %s,
                            visibility = %s,
                            author_display_mode = %s,
                            verified_applicant = %s,
                            confidentiality_ack = %s,
                            updated_at = NOW()
                        WHERE id = %s
                        RETURNING *;
                        """,
                        (
                            company_id,
                            posting_id,
                            app_id,
                            stage,
                            technical_questions,
                            takeaways,
                            offer_details,
                            oa_date or None,
                            interview_date or None,
                            interview_round,
                            visibility,
                            author_display_mode,
                            verified_applicant,
                            confidentiality_ack,
                            log_id,
                        ),
                    )
                else:
                    cur.execute(
                        """
                        INSERT INTO experience_logs (
                            company_id, posting_id, application_id, author_user_id,
                            stage, technical_questions, takeaways, offer_details,
                            oa_date, interview_date, interview_round,
                            visibility, author_display_mode, verified_applicant,
                            confidentiality_ack, created_at, updated_at
                        )
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NOW(), NOW())
                        RETURNING *;
                        """,
                        (
                            company_id,
                            posting_id,
                            app_id,
                            author_user_id,
                            stage,
                            technical_questions,
                            takeaways,
                            offer_details,
                            oa_date or None,
                            interview_date or None,
                            interview_round,
                            visibility,
                            author_display_mode,
                            verified_applicant,
                            confidentiality_ack,
                        ),
                    )
                row = cur.fetchone()
            conn.commit()
        return dict(row)

    def get_experience_log_by_id(self, log_id: int) -> Optional[Dict[str, Any]]:
        """Retrieves a single experience log by ID."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute("SELECT * FROM experience_logs WHERE id = %s;", (log_id,))
                row = cur.fetchone()
                return dict(row) if row else None

    def delete_experience_log(self, log_id: int, author_user_id: Optional[int] = None) -> bool:
        """Deletes an experience log owned by the author."""
        with self.get_connection() as conn:
            with conn.cursor() as cur:
                if author_user_id is not None:
                    cur.execute("DELETE FROM experience_logs WHERE id = %s AND author_user_id = %s;", (log_id, author_user_id))
                else:
                    cur.execute("DELETE FROM experience_logs WHERE id = %s;", (log_id,))
                deleted = cur.rowcount > 0
            conn.commit()
        return deleted

    # =========================================================================
    # External Prep Resources (Tavily-pulled from LeetCode, Blind, GfG)
    # =========================================================================

    def save_prep_resource(
        self,
        company_id: int,
        snippet: str,
        source: str,
        url: str,
        stage: Optional[str] = None,
        title: Optional[str] = None,
        posting_id: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Saves an externally-pulled interview prep resource."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """
                    INSERT INTO prep_resources (company_id, posting_id, stage, title, snippet, source, url, fetched_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, NOW())
                    RETURNING *;
                    """,
                    (company_id, posting_id, stage, title, snippet, source, url),
                )
                row = cur.fetchone()
            conn.commit()
        return dict(row)

    def clear_prep_resources_for_company(self, company_id: int) -> int:
        """Clears previously fetched external prep resources for a company."""
        with self.get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM prep_resources WHERE company_id = %s;", (company_id,))
                deleted = cur.rowcount
            conn.commit()
        return deleted

    # =========================================================================
    # Merged Experience & External Prep Query
    # =========================================================================

    def get_merged_experiences(
        self,
        company_id: int,
        stage_filter: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """Retrieves merged community experience logs and external prep resources for a company.

        Community logs only include shared entries with author display masked ('Anonymous' or User name, never raw email).
        External entries carry direct links back to original source platforms.
        """
        query = """
            -- Community (internal, user-submitted)
            SELECT 
                el.id,
                'community' AS source_type,
                el.stage,
                el.technical_questions,
                el.takeaways,
                el.offer_details,
                CASE 
                    WHEN el.author_display_mode = 'anonymous' THEN 'Anonymous' 
                    ELSE COALESCE(u.name, 'Argus Member') 
                END AS author,
                el.verified_applicant,
                NULL AS url,
                el.created_at,
                el.author_user_id,
                el.visibility
            FROM experience_logs el 
            LEFT JOIN users u ON u.id = el.author_user_id
            WHERE el.company_id = %s AND el.visibility = 'shared'
              AND (%s IS NULL OR el.stage = %s)

            UNION ALL

            -- External (Tavily-pulled)
            SELECT 
                pr.id,
                'external' AS source_type,
                pr.stage,
                pr.snippet AS technical_questions,
                NULL AS takeaways,
                NULL AS offer_details,
                pr.source AS author,
                FALSE AS verified_applicant,
                pr.url,
                pr.fetched_at AS created_at,
                NULL AS author_user_id,
                'shared' AS visibility
            FROM prep_resources pr
            WHERE pr.company_id = %s
              AND (%s IS NULL OR pr.stage = %s)

            ORDER BY created_at DESC;
        """
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    query,
                    (company_id, stage_filter, stage_filter, company_id, stage_filter, stage_filter),
                )
                rows = cur.fetchall()
                results = []
                for r in rows:
                    item = dict(r)
                    if item.get("created_at"):
                        item["created_at"] = str(item["created_at"])
                    results.append(item)
                return results

    # =========================================================================
    # Resume Versions Management
    # =========================================================================

    def create_resume_version(
        self,
        file_name: str,
        file_path: str,
        file_size: int,
        file_hash: str,
        mime_type: str,
        label: str,
        extracted_text: str,
    ) -> Dict[str, Any]:
        """Creates an immutable resume version record."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """
                    INSERT INTO resume_versions (
                        file_name, file_path, file_size, file_hash, mime_type, label, extracted_text, created_at
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, NOW())
                    RETURNING id, file_name, file_path, file_size, file_hash, mime_type, label, extracted_text, is_archived, created_at;
                    """,
                    (file_name, file_path, file_size, file_hash, mime_type, label, extracted_text),
                )
                row = cur.fetchone()
            conn.commit()
        item = dict(row)
        if item.get("created_at"):
            item["created_at"] = str(item["created_at"])
        return item

    def get_resume_version_by_hash(self, file_hash: str) -> Optional[Dict[str, Any]]:
        """Retrieves a resume version by its SHA-256 hash for deduplication."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    "SELECT * FROM resume_versions WHERE file_hash = %s;",
                    (file_hash,),
                )
                row = cur.fetchone()
                if not row:
                    return None
                item = dict(row)
                if item.get("created_at"):
                    item["created_at"] = str(item["created_at"])
                return item

    def get_resume_version_by_id(self, resume_id: int) -> Optional[Dict[str, Any]]:
        """Retrieves a resume version by ID."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    "SELECT * FROM resume_versions WHERE id = %s;",
                    (resume_id,),
                )
                row = cur.fetchone()
                if not row:
                    return None
                item = dict(row)
                if item.get("created_at"):
                    item["created_at"] = str(item["created_at"])
                return item

    def list_resume_versions(self, include_archived: bool = False) -> List[Dict[str, Any]]:
        """Lists resume versions ordered by creation date desc."""
        query = "SELECT id, file_name, file_size, file_hash, mime_type, label, is_archived, created_at, LENGTH(extracted_text) as text_length FROM resume_versions"
        if not include_archived:
            query += " WHERE is_archived = FALSE"
        query += " ORDER BY created_at DESC;"

        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(query)
                rows = cur.fetchall()
                results = []
                for r in rows:
                    item = dict(r)
                    if item.get("created_at"):
                        item["created_at"] = str(item["created_at"])
                    results.append(item)
                return results

    def update_resume_version_label(self, resume_id: int, label: str) -> Optional[Dict[str, Any]]:
        """Updates the label of an existing resume version."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """
                    UPDATE resume_versions
                    SET label = %s
                    WHERE id = %s
                    RETURNING id, file_name, file_path, file_size, file_hash, mime_type, label, is_archived, created_at;
                    """,
                    (label, resume_id),
                )
                row = cur.fetchone()
            conn.commit()
        if not row:
            return None
        item = dict(row)
        if item.get("created_at"):
            item["created_at"] = str(item["created_at"])
        return item

    def archive_resume_version(self, resume_id: int, is_archived: bool = True) -> Optional[Dict[str, Any]]:
        """Archives or restores a resume version."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """
                    UPDATE resume_versions
                    SET is_archived = %s
                    WHERE id = %s
                    RETURNING id, file_name, file_size, file_hash, mime_type, label, is_archived, created_at;
                    """,
                    (is_archived, resume_id),
                )
                row = cur.fetchone()
            conn.commit()
        if not row:
            return None
        item = dict(row)
        if item.get("created_at"):
            item["created_at"] = str(item["created_at"])
        return item

    def get_ats_score_by_hashes(self, resume_hash: str, jd_hash: str) -> Optional[Dict[str, Any]]:
        """Retrieves cached ATS score for exact (resume_hash, jd_hash) pair."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """
                    SELECT id, resume_version_id, posting_id, score, breakdown_json, resume_hash, jd_hash, created_at
                    FROM ats_scores
                    WHERE resume_hash = %s AND jd_hash = %s;
                    """,
                    (resume_hash, jd_hash),
                )
                row = cur.fetchone()
                if not row:
                    return None
                item = dict(row)
                if item.get("created_at"):
                    item["created_at"] = str(item["created_at"])
                return item

    def save_ats_score(
        self,
        resume_version_id: int,
        posting_id: int,
        score: int,
        breakdown_json: Dict[str, Any],
        resume_hash: str,
        jd_hash: str,
    ) -> Dict[str, Any]:
        """Saves or updates an ATS score record, caching by (resume_hash, jd_hash)."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """
                    INSERT INTO ats_scores (resume_version_id, posting_id, score, breakdown_json, resume_hash, jd_hash, created_at)
                    VALUES (%s, %s, %s, %s, %s, %s, NOW())
                    ON CONFLICT (resume_hash, jd_hash)
                    DO UPDATE SET
                        score = EXCLUDED.score,
                        breakdown_json = EXCLUDED.breakdown_json,
                        created_at = NOW()
                    RETURNING id, resume_version_id, posting_id, score, breakdown_json, resume_hash, jd_hash, created_at;
                    """,
                    (resume_version_id, posting_id, score, Json(breakdown_json), resume_hash, jd_hash),
                )
                row = cur.fetchone()
            conn.commit()
        item = dict(row)
        if item.get("created_at"):
            item["created_at"] = str(item["created_at"])
        return item

    def cleanup_old_data(
        self,
        posting_retention_days: Optional[int] = None,
        raw_json_retention_days: Optional[int] = None,
    ) -> Dict[str, int]:
        """Cleans up old postings, raw JSON payloads, snapshots, and health records to prevent Neon DB bloat.

        Rules:
        a) Delete postings where last_seen_at is older than posting_retention_days (default 30)
           that have NO row in applications. NEVER delete a posting that has an application!
        b) Set raw_json = NULL for postings older than raw_json_retention_days (default 14) without an application.
        c) Snapshot pruning: keep only latest 2 snapshots per company.
        d) Company run health pruning: keep only latest 30 rows per company.
        """
        posting_days = (
            posting_retention_days
            if posting_retention_days is not None
            else int(os.getenv("POSTING_RETENTION_DAYS", "30"))
        )
        raw_json_days = (
            raw_json_retention_days
            if raw_json_retention_days is not None
            else int(os.getenv("RAW_JSON_RETENTION_DAYS", "14"))
        )

        with self.get_connection() as conn:
            with conn.cursor() as cur:
                # a) Delete old postings without applications
                cur.execute(
                    """
                    DELETE FROM postings
                    WHERE last_seen_at < NOW() - (%s || ' days')::INTERVAL
                      AND id NOT IN (SELECT posting_id FROM applications WHERE posting_id IS NOT NULL);
                    """,
                    (posting_days,),
                )
                deleted_postings = cur.rowcount

                # b) Nullify old raw_json without applications
                cur.execute(
                    """
                    UPDATE postings
                    SET raw_json = NULL,
                        updated_at = NOW()
                    WHERE raw_json IS NOT NULL
                      AND last_seen_at < NOW() - (%s || ' days')::INTERVAL
                      AND id NOT IN (SELECT posting_id FROM applications WHERE posting_id IS NOT NULL);
                    """,
                    (raw_json_days,),
                )
                pruned_raw_json = cur.rowcount

                # c) Keep only latest 2 snapshots per company
                cur.execute(
                    """
                    DELETE FROM snapshots
                    WHERE id IN (
                        SELECT id FROM (
                            SELECT id, ROW_NUMBER() OVER (PARTITION BY company_id ORDER BY fetched_at DESC, id DESC) AS rn
                            FROM snapshots
                        ) ranked
                        WHERE ranked.rn > 2
                    );
                    """
                )
                pruned_snapshots = cur.rowcount

                # d) Keep only latest 30 health records per company
                cur.execute(
                    """
                    DELETE FROM company_run_health
                    WHERE id IN (
                        SELECT id FROM (
                            SELECT id, ROW_NUMBER() OVER (PARTITION BY company_id ORDER BY ran_at DESC, id DESC) AS rn
                            FROM company_run_health
                        ) ranked
                        WHERE ranked.rn > 30
                    );
                    """
                )
                pruned_health = cur.rowcount

            conn.commit()

        import logging
        logger = logging.getLogger(__name__)
        logger.info(
            f"[cleanup_old_data] Completed: deleted {deleted_postings} postings (> {posting_days}d), "
            f"cleared {pruned_raw_json} raw_json (> {raw_json_days}d), "
            f"pruned {pruned_snapshots} snapshots (kept <= 2/company), "
            f"pruned {pruned_health} health records (kept <= 30/company)"
        )

        return {
            "deleted_postings": deleted_postings,
            "pruned_raw_json": pruned_raw_json,
            "pruned_snapshots": pruned_snapshots,
            "pruned_health_records": pruned_health,
        }

    def record_company_health(
        self,
        company_id: int,
        status: str,
        jobs_fetched: int = 0,
        error: Optional[str] = None,
        duration: Optional[float] = None,
    ) -> int:
        """Records a single company health run into company_run_health."""
        with self.get_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO company_run_health (company_id, status, jobs_fetched, error, duration, ran_at)
                    VALUES (%s, %s, %s, %s, %s, NOW())
                    RETURNING id;
                    """,
                    (company_id, status, jobs_fetched, error, duration),
                )
                health_id = cur.fetchone()[0]
            conn.commit()
        return health_id

    def get_company_health_summary(self) -> List[Dict[str, Any]]:
        """Returns health telemetry, consecutive failure counts, and latest run per company."""
        with self.get_connection() as conn:
            with conn.cursor(cursor_factory=RealDictCursor) as cur:
                cur.execute(
                    """
                    SELECT 
                        c.id AS company_id,
                        c.name AS company_name,
                        c.ats_type,
                        c.careers_page_url,
                        c.last_checked_at,
                        h.status AS last_status,
                        h.jobs_fetched AS last_jobs_fetched,
                        h.error AS last_error,
                        h.duration AS last_duration,
                        h.ran_at AS last_ran_at
                    FROM companies c
                    LEFT JOIN LATERAL (
                        SELECT status, jobs_fetched, error, duration, ran_at
                        FROM company_run_health
                        WHERE company_id = c.id
                        ORDER BY ran_at DESC, id DESC
                        LIMIT 1
                    ) h ON TRUE
                    ORDER BY c.name;
                    """
                )
                summary_rows = cur.fetchall()

                cur.execute(
                    """
                    SELECT company_id, status, jobs_fetched, ran_at
                    FROM company_run_health
                    ORDER BY company_id, ran_at DESC;
                    """
                )
                all_runs = cur.fetchall()

        runs_by_company: Dict[int, List[Dict[str, Any]]] = {}
        for r in all_runs:
            runs_by_company.setdefault(r["company_id"], []).append(r)

        results = []
        for row in summary_rows:
            cid = row["company_id"]
            c_runs = runs_by_company.get(cid, [])
            consecutive_failures = 0
            for run in c_runs:
                if run["status"] in ("failed", "warning") or run["jobs_fetched"] == 0:
                    consecutive_failures += 1
                else:
                    break

            res = dict(row)
            res["consecutive_failures"] = consecutive_failures
            if res.get("last_ran_at"):
                res["last_ran_at"] = str(res["last_ran_at"])
            if res.get("last_checked_at"):
                res["last_checked_at"] = str(res["last_checked_at"])
            results.append(res)
        return results




if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Argus Database Management CLI")
    parser.add_argument("--init", action="store_true", help="Initialize database schema")
    parser.add_argument("--seed", action="store_true", help="Seed candidate project portfolio")
    parser.add_argument("--list-projects", action="store_true", help="List all candidate projects")
    parser.add_argument("--sync-companies", action="store_true", help="Sync target companies from config/companies.yaml")
    parser.add_argument("--list-companies", action="store_true", help="List all companies in database")
    args = parser.parse_args()

    db = DatabaseManager()

    try:
        if args.init:
            print("Initializing database schema...")
            db.init_schema()
            print("Schema initialized successfully.")

        if args.seed:
            print("Seeding projects portfolio...")
            count = db.seed_projects()
            print(f"Successfully seeded/updated {count} projects.")

        if args.sync_companies:
            print("Syncing target companies from config...")
            count = db.sync_companies_from_config()
            print(f"Successfully synced {count} companies into database.")

        if args.list_projects:
            projects = db.get_all_projects()
            print(f"\n--- Ground Truth Candidate Projects ({len(projects)}) ---")
            for p in projects:
                print(f"• [{p.id}] {p.name}: {p.summary[:80]}...")
                print(f"  Tags: {', '.join(p.tags)}")

        if args.list_companies:
            companies = db.get_all_companies()
            print(f"\n--- Monitored Companies ({len(companies)}) ---")
            for c in companies:
                print(f"• [{c.id}] {c.name} (ATS: {c.ats_type}) -> {c.careers_page_url}")

        if not (args.init or args.seed or args.sync_companies or args.list_projects or args.list_companies):
            parser.print_help()

    except Exception as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)
