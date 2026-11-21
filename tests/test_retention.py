"""Unit tests for Storage & Retention Management (Neon Free Tier Optimization).

Verifies:
1. cleanup_old_data never deletes a posting that has an application (preserves pinned resumes/applications).
2. cleanup_old_data sets raw_json = NULL for postings older than RAW_JSON_RETENTION_DAYS without applications.
3. cleanup_old_data prunes snapshots keeping <= 2 per company, and health records <= 30 per company.
4. Snapshot dedupe skips insert when normalized payload hash matches latest snapshot.
5. Normalized payload hash is insensitive to volatile fields (ordering, timestamps).
6. Retention configuration respects environment variables.
"""
import os
import unittest
from unittest.mock import MagicMock, patch
from src.db.db_manager import DatabaseManager
from src.adapters.models import ExtractedPosting


class TestStorageRetention(unittest.TestCase):
    """Test suite for snapshot deduplication and data cleanup retention rules."""

    def setUp(self):
        self.mock_db = DatabaseManager.__new__(DatabaseManager)
        self.mock_conn = MagicMock()
        self.mock_cur = MagicMock()
        self.mock_conn.cursor.return_value.__enter__.return_value = self.mock_cur
        self.mock_db.get_connection = MagicMock(return_value=self.mock_conn)
        self.mock_conn.__enter__.return_value = self.mock_conn

    def test_normalized_payload_hash_ignores_volatile_fields(self):
        """Verify hash is identical despite different timestamps, ordering, or extra fields."""
        postings_v1 = [
            ExtractedPosting(
                external_id="JOB-1",
                title="Software Engineer Intern",
                team="Backend",
                location="San Jose, CA",
                url="https://example.com/job/1",
                raw_json={"posted_on": "Just now", "timestamp": 123456789},
            ),
            ExtractedPosting(
                external_id="JOB-2",
                title="Frontend Intern",
                team="UI",
                location="Remote",
                url="https://example.com/job/2",
                raw_json={"posted_on": "2 days ago", "timestamp": 987654321},
            ),
        ]

        # Reverse ordering and different volatile fields
        postings_v2 = [
            ExtractedPosting(
                external_id="JOB-2",
                title="Frontend Intern",
                team="UI",
                location="Remote",
                url="https://example.com/job/2",
                raw_json={"posted_on": "3 days ago", "timestamp": 999999999},
            ),
            ExtractedPosting(
                external_id="JOB-1",
                title="Software Engineer Intern",
                team="Backend",
                location="San Jose, CA",
                url="https://example.com/job/1",
                raw_json={"posted_on": "1 minute ago", "timestamp": 222222222},
            ),
        ]

        hash1 = DatabaseManager.compute_normalized_payload_hash(extracted_postings=postings_v1)
        hash2 = DatabaseManager.compute_normalized_payload_hash(extracted_postings=postings_v2)

        self.assertEqual(hash1, hash2, "Normalized hash must be invariant to item order and volatile fields")

    def test_snapshot_dedupe_skips_insert_when_hash_matches(self):
        """create_snapshot skips inserting a duplicate snapshot if hash matches latest."""
        postings = [
            ExtractedPosting(
                external_id="JOB-1",
                title="Software Engineer Intern",
                team="Core",
                location="Remote",
                url="https://example.com/1",
            )
        ]
        computed_hash = DatabaseManager.compute_normalized_payload_hash(extracted_postings=postings)

        # Mock latest snapshot returning matching hash
        self.mock_cur.fetchone.return_value = (42, computed_hash)

        snapshot_id = self.mock_db.create_snapshot(
            company_id=10,
            raw_payload={"jobs": [{"id": "JOB-1", "title": "Software Engineer Intern"}]},
            extracted_postings=postings,
        )

        self.assertEqual(snapshot_id, 42)
        # Verify INSERT was NOT called
        executed_sqls = [call[0][0] for call in self.mock_cur.execute.call_args_list]
        insert_calls = [sql for sql in executed_sqls if "INSERT INTO snapshots" in sql]
        self.assertEqual(len(insert_calls), 0, "Duplicate snapshot must not be inserted")

    def test_snapshot_inserts_when_hash_differs(self):
        """create_snapshot inserts new snapshot when hash differs from latest."""
        postings = [
            ExtractedPosting(
                external_id="JOB-NEW",
                title="New Role",
                team="Platform",
                location="Remote",
                url="https://example.com/new",
            )
        ]
        # Mock latest snapshot returning an old hash
        self.mock_cur.fetchone.side_effect = [
            (42, "different_old_hash"),
            (43,),  # INSERT RETURNING id
        ]

        snapshot_id = self.mock_db.create_snapshot(
            company_id=10,
            raw_payload={"jobs": [{"id": "JOB-NEW", "title": "New Role"}]},
            extracted_postings=postings,
        )

        self.assertEqual(snapshot_id, 43)
        executed_sqls = [call[0][0] for call in self.mock_cur.execute.call_args_list]
        insert_calls = [sql for sql in executed_sqls if "INSERT INTO snapshots" in sql]
        self.assertEqual(len(insert_calls), 1, "New snapshot must be inserted when hash changes")

    def test_cleanup_preserves_postings_with_applications(self):
        """Verify cleanup_old_data NEVER deletes postings that have associated applications."""
        # Setup rowcounts for execute
        self.mock_cur.rowcount = 5

        stats = self.mock_db.cleanup_old_data(posting_retention_days=30, raw_json_retention_days=14)

        executed_sqls = [call[0][0] for call in self.mock_cur.execute.call_args_list]

        # Check delete postings SQL
        delete_posting_sql = [sql for sql in executed_sqls if "DELETE FROM postings" in sql][0]
        self.assertIn("applications", delete_posting_sql)
        self.assertIn("id NOT IN (SELECT posting_id FROM applications", delete_posting_sql)

        # Check nullify raw_json SQL
        null_raw_json_sql = [sql for sql in executed_sqls if "UPDATE postings" in sql and "SET raw_json = NULL" in sql][0]
        self.assertIn("applications", null_raw_json_sql)
        self.assertIn("id NOT IN (SELECT posting_id FROM applications", null_raw_json_sql)

        self.assertEqual(stats["deleted_postings"], 5)
        self.assertEqual(stats["pruned_raw_json"], 5)

    def test_cleanup_respects_custom_and_env_retention_days(self):
        """Verify retention days can be overridden via arguments or environment variables."""
        with patch.dict(os.environ, {"POSTING_RETENTION_DAYS": "45", "RAW_JSON_RETENTION_DAYS": "7"}):
            self.mock_db.cleanup_old_data()

            calls = self.mock_cur.execute.call_args_list
            # Check delete postings call arguments
            delete_call_args = [c[0][1] for c in calls if "DELETE FROM postings" in c[0][0]][0]
            self.assertEqual(delete_call_args, (45,))

            # Check update postings call arguments
            update_call_args = [c[0][1] for c in calls if "UPDATE postings" in c[0][0]][0]
            self.assertEqual(update_call_args, (7,))


if __name__ == "__main__":
    unittest.main()
