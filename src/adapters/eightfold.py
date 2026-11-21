"""Eightfold AI career portal adapter (American Express, PayPal, etc.).

Eightfold career sites load jobs via their apply API or PCSX search API:
  GET https://{tenant}.eightfold.ai/api/apply/v2/jobs
  GET https://{tenant}.eightfold.ai/api/pcsx/search
"""
from typing import Dict, Any, List, Optional
from urllib.parse import urlparse
import logging
from .base import BaseAdapter
from .models import ExtractedPosting

logger = logging.getLogger(__name__)


class EightfoldAdapter(BaseAdapter):
    """Adapter for Eightfold AI career portal search API."""

    def __init__(
        self,
        company_name: str,
        careers_url: str,
        ats_url: Optional[str] = None,
        query: str = "intern",
        limit: int = 50,
        domain: Optional[str] = None,
        **kwargs,
    ):
        super().__init__(company_name, careers_url, ats_url=ats_url, **kwargs)
        self.query = query
        self.limit = limit
        self.custom_domain = domain
        self._resolve_api_url()

    def _resolve_api_url(self) -> None:
        source_url = self.ats_url or self.careers_url
        parsed = urlparse(source_url)
        netloc = parsed.netloc or "jobs.eightfold.ai"
        
        # Determine tenant domain query parameter
        if self.custom_domain:
            self.domain = self.custom_domain
        elif "paypal" in netloc.lower() or "paypal" in self.company_name.lower():
            self.domain = "paypal.com"
        else:
            self.domain = netloc.split(".")[0]

        self.base_url = f"{parsed.scheme or 'https'}://{netloc}"
        self.pcsx_url = f"{self.base_url}/api/pcsx/search"
        self.apply_url = f"{self.base_url}/api/apply/v2/jobs"

    def get_headers(self) -> Dict[str, str]:
        headers = super().get_headers()
        headers["Referer"] = self.careers_url or self.base_url
        headers["Accept"] = "application/json, text/plain, */*"
        return headers

    def fetch_raw_payload(self) -> Dict[str, Any]:
        """Fetches raw JSON from Eightfold AI API, trying PCSX and v2 endpoints."""
        params = {
            "domain": self.domain,
            "start": 0,
            "num": self.limit,
            "query": self.query,
        }

        # For PayPal and modern Eightfold portals, try PCSX first
        if "paypal" in self.base_url.lower() or "pcsx" in self.extra_kwargs:
            try:
                return self.http_get_json(self.pcsx_url, params=params)
            except Exception as exc:
                logger.warning(f"[{self.company_name}] Eightfold PCSX search failed ({exc}), trying v2 API")

        # Fallback to apply/v2/jobs
        try:
            return self.http_get_json(self.apply_url, params=params)
        except Exception as exc:
            # If v2 failed and we didn't try PCSX yet, attempt PCSX as fallback
            if "paypal" not in self.base_url.lower():
                try:
                    return self.http_get_json(self.pcsx_url, params=params)
                except Exception:
                    pass
            logger.warning(f"[{self.company_name}] Eightfold API fetch failed: {exc}")
            return {"positions": [], "error": str(exc)}

    def parse_postings(self, raw_payload: Dict[str, Any]) -> List[ExtractedPosting]:
        """Extracts normalized job postings from Eightfold JSON."""
        # Support both v2 positions and PCSX data.positions
        positions = (
            raw_payload.get("data", {}).get("positions")
            if isinstance(raw_payload.get("data"), dict)
            else None
        )
        if positions is None:
            positions = raw_payload.get("positions") or raw_payload.get("jobs") or []

        extracted = []

        for item in positions:
            if not isinstance(item, dict):
                continue

            job_id = str(item.get("id") or item.get("position_id") or item.get("displayJobId") or "").strip()
            title = (item.get("name") or item.get("title") or "").strip()
            if not job_id or not title:
                continue

            # Resolve posting link
            raw_url = item.get("canonicalPositionUrl") or item.get("url") or item.get("positionUrl")
            if raw_url:
                if str(raw_url).startswith("http"):
                    url = str(raw_url)
                elif str(raw_url).startswith("/"):
                    url = f"{self.base_url}{raw_url}"
                else:
                    url = f"{self.base_url}/{raw_url}"
            else:
                url = f"{self.careers_url}#job/{job_id}"

            locations = item.get("locations") or item.get("standardizedLocations") or []
            if locations and isinstance(locations, list):
                location = locations[0]
            elif item.get("location"):
                location = item.get("location")
            else:
                location = "Multiple Locations"

            team = item.get("department") or item.get("business_unit") or "Engineering"

            extracted.append(
                ExtractedPosting(
                    external_id=job_id,
                    title=title,
                    team=str(team),
                    location=str(location),
                    url=url,
                    deadline=None,
                    raw_json=item,
                )
            )

        return extracted
