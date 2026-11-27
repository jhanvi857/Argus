import React, { useState } from 'react';
import { 
  Search, 
  Filter, 
  Sparkles, 
  ExternalLink, 
  CheckCircle2
} from 'lucide-react';
import { Posting, Company, PostingStatus, UserProfile } from '../../types';
import { GLOBAL_COUNTRIES } from '../../data/countries';

interface OpportunitiesViewProps {
  postings: Posting[];
  companies: Company[];
  selectedPosting: Posting | null;
  onSelectPosting: (posting: Posting, tab?: 'jd' | 'matcher' | 'application') => void;
  onStatusChange: (postingId: number, newStatus: PostingStatus) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  currentUser?: UserProfile | null;
}

export const isInternPosting = (p: Posting): boolean => {
  const text = `${p.title || ''} ${p.team || ''}`.toLowerCase();
  return /\b(intern|internship|summer\s+analyst|co-?op|undergrad|student|campus)\b/i.test(text);
};

export const isExperiencedPosting = (p: Posting): boolean => {
  const text = `${p.title || ''} ${p.team || ''}`.toLowerCase();
  const hasIntern = /\b(intern|internship|summer\s+analyst|co-?op|undergrad|student|campus)\b/i.test(text);
  const hasExpOrFullTime = /\b(sde\s*[1-2iI]+|software\s+engineer|backend\s+engineer|systems\s+engineer|infrastructure\s+engineer|engineer\s*[1-2iI]+|developer)\b/i.test(text);
  return !hasIntern && hasExpOrFullTime;
};

export const isNewGradPosting = (p: Posting): boolean => {
  const text = `${p.title || ''} ${p.team || ''}`.toLowerCase();
  const hasNewGrad = /\b(new\s+grad|new\s+graduate|graduate|entry\s+level|college\s+grad|university\s+graduate|associate\s+software|associate\s+engineer|rotational)\b/i.test(text);
  const hasIntern = /\b(intern|internship|summer\s+analyst|co-?op)\b/i.test(text);
  return hasNewGrad && !hasIntern;
};

export const OpportunitiesView: React.FC<OpportunitiesViewProps> = ({
  postings,
  companies,
  onSelectPosting,
  searchQuery,
  onSearchChange,
  currentUser
}) => {
  const initialRoleLevel = currentUser?.preferences?.role_level || 'all';
  const initialLocation = React.useMemo(() => {
    const locs = currentUser?.preferences?.locations;
    if (locs && locs.length === 1) {
      const match = GLOBAL_COUNTRIES.find(c => c.name.toLowerCase() === locs[0].toLowerCase() || c.id.toLowerCase() === locs[0].toLowerCase());
      if (match) return match.id;
    }
    return 'all';
  }, [currentUser?.preferences?.locations]);

  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [roleLevelFilter, setRoleLevelFilter] = useState<'all' | 'intern' | 'new_grad' | 'experienced'>(initialRoleLevel);
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(null);
  const [filterOnlyRelevant, setFilterOnlyRelevant] = useState<boolean>(true);
  const [selectedLocation, setSelectedLocation] = useState<string>(initialLocation);

  // Helper to test if a posting matches a country preset
  const matchesLocationPreset = (p: Posting, countryId: string): boolean => {
    if (countryId === 'all') return true;
    const country = GLOBAL_COUNTRIES.find(c => c.id === countryId);
    if (!country || country.keywords.length === 0) return true;
    const locStr = typeof p.location === 'string' ? p.location : (p.location as any)?.name || 'Multiple Locations';
    const text = (locStr + ' ' + (p.title || '')).toLowerCase();
    return country.keywords.some(k => {
      if (k.length <= 3) {
        return new RegExp(`\\b${k}\\b`, 'i').test(text);
      }
      return text.includes(k);
    });
  };

  const isExpired = (p: Posting): boolean => {
    if (!p.deadline) return false;
    const t = Date.parse(p.deadline.replace(' ', 'T'));
    return !Number.isNaN(t) && t < Date.now();
  };

  const matchesRole = (p: Posting, level: 'all' | 'intern' | 'new_grad' | 'experienced'): boolean => {
    if (level === 'intern') return isInternPosting(p);
    if (level === 'new_grad') return isNewGradPosting(p);
    if (level === 'experienced') return isExperiencedPosting(p);
    return true;
  };

  const matchesFilters = (p: Posting, exclude?: 'status' | 'location' | 'role'): boolean => {
    if (filterOnlyRelevant && (!p.relevant || isExpired(p))) return false;
    if (exclude !== 'status' && statusFilter !== 'all' && p.status !== statusFilter) return false;
    if (exclude !== 'role' && !matchesRole(p, roleLevelFilter)) return false;
    if (selectedCompanyId !== null && p.company_id !== selectedCompanyId) return false;
    if (exclude !== 'location' && selectedLocation !== 'all' && !matchesLocationPreset(p, selectedLocation)) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const locStr = typeof p.location === 'string' ? p.location : (p.location as any)?.name || 'Multiple Locations';
      const matchTitle = (p.title || '').toLowerCase().includes(q);
      const matchComp = (p.company_name || '').toLowerCase().includes(q);
      const matchTeam = (p.team || '').toLowerCase().includes(q);
      const matchLoc = locStr.toLowerCase().includes(q);
      const matchSkills = (p.required_skills || []).some(s => (s || '').toLowerCase().includes(q));
      if (!matchTitle && !matchComp && !matchTeam && !matchLoc && !matchSkills) return false;
    }
    return true;
  };

  const matchesBaseFilters = (p: Posting): boolean => matchesFilters(p, 'role');

  const locationBaseFiltered = postings.filter(p => matchesFilters(p, 'location'));
  const getLocationCount = (countryId: string): number => {
    if (countryId === 'all') return locationBaseFiltered.length;
    return locationBaseFiltered.filter(p => matchesLocationPreset(p, countryId)).length;
  };

  // Filter list
  const baseFiltered = postings.filter(matchesBaseFilters);
  const filteredPostings = postings.filter(p => matchesBaseFilters(p) && matchesRole(p, roleLevelFilter));

  const displayCompanies = companies.length > 0 
    ? companies 
    : Array.from(new Set(postings.map(p => p.company_name))).filter(Boolean).map((name, idx) => {
        const matching = postings.filter(p => p.company_name === name);
        return {
          id: matching[0]?.company_id || (idx + 1),
          name,
          category: 'enterprise_mnc' as any,
          ats_type: 'custom' as any,
          careers_page_url: '#',
          is_healthy: true,
          enabled: true,
          new_postings_count: matching.filter(p => p.status === 'new' && p.relevant).length,
          total_postings_count: matching.length
        } as Company;
      });

  const statusBaseFiltered = postings.filter(p => matchesFilters(p, 'status'));
  const statusCounts = {
    all: statusBaseFiltered.length,
    new: statusBaseFiltered.filter(p => p.status === 'new').length,
    reviewed: statusBaseFiltered.filter(p => p.status === 'reviewed').length,
    needs_review: statusBaseFiltered.filter(p => p.status === 'needs_review').length,
    applied: statusBaseFiltered.filter(p => p.status === 'applied').length,
    ignored: statusBaseFiltered.filter(p => p.status === 'ignored').length
  };

  const roleCounts = {
    all: baseFiltered.length,
    intern: baseFiltered.filter(p => matchesRole(p, 'intern')).length,
    new_grad: baseFiltered.filter(p => matchesRole(p, 'new_grad')).length,
    experienced: baseFiltered.filter(p => matchesRole(p, 'experienced')).length
  };


  return (
    <div>
      {/* Page Header */}
      <div className="page-header-container">
        <div>
          <h1 className="page-title">Opportunities</h1>
          <p className="page-subtitle">
            Relevant software engineering roles detected across your monitored official company career endpoints.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            className={`btn-sm ${filterOnlyRelevant ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setFilterOnlyRelevant(!filterOnlyRelevant)}
            title="Filter to postings verified relevant to your profile preferences"
          >
            <CheckCircle2 size={13} />
            <span>{filterOnlyRelevant ? 'Relevant Only (Active)' : 'Show All Postings'}</span>
          </button>
        </div>
      </div>

      {/* Filter Tabs & Search Bar */}
      <div style={{
        backgroundColor: 'var(--bg-white)',
        border: '1px solid var(--gray-200)',
        borderRadius: 'var(--border-radius-md)',
        padding: '16px 20px',
        marginBottom: '24px',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        boxShadow: 'var(--shadow-xs)'
      }}>
        {/* Top Filter Controls */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
          {/* Status Tabs */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', backgroundColor: 'var(--gray-100)', padding: '3px', borderRadius: 'var(--border-radius-sm)' }}>
            {[
              { id: 'all', label: 'All Postings' },
              { id: 'new', label: 'New', count: statusCounts.new, isNew: true },
              { id: 'reviewed', label: 'Interested', count: statusCounts.reviewed },
              { id: 'needs_review', label: 'Needs Review', count: statusCounts.needs_review },
              { id: 'applied', label: 'Applied', count: statusCounts.applied },
              { id: 'ignored', label: 'Ignored', count: statusCounts.ignored }
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                style={{
                  border: 'none',
                  background: statusFilter === tab.id ? 'var(--bg-white)' : 'transparent',
                  color: statusFilter === tab.id ? 'var(--primary-navy)' : 'var(--gray-600)',
                  fontWeight: statusFilter === tab.id ? 700 : 500,
                  fontSize: '12.5px',
                  padding: '6px 12px',
                  borderRadius: '4px',
                  cursor: 'pointer',
                  boxShadow: statusFilter === tab.id ? 'var(--shadow-xs)' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && tab.count > 0 && (
                  <span style={{
                    fontSize: '10.5px',
                    padding: '1px 5px',
                    borderRadius: '10px',
                    backgroundColor: tab.isNew ? 'var(--accent-crimson)' : 'var(--gray-200)',
                    color: tab.isNew ? 'white' : 'var(--gray-700)',
                    fontWeight: 700
                  }}>
                    {tab.count}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Company & Global Location Dropdowns */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <select
              className="form-select"
              value={selectedCompanyId === null ? 'all' : selectedCompanyId}
              onChange={e => setSelectedCompanyId(e.target.value === 'all' ? null : Number(e.target.value))}
              style={{ fontSize: '12.5px', padding: '6px 10px', height: '34px' }}
            >
              <option value="all">All Companies ({displayCompanies.length})</option>
              {displayCompanies.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.total_postings_count})
                </option>
              ))}
            </select>

            <select
              className="form-select"
              value={selectedLocation}
              onChange={e => setSelectedLocation(e.target.value)}
              style={{ fontSize: '12.5px', padding: '6px 10px', height: '34px', minWidth: '220px' }}
            >
              <option value="all">All Global Locations ({getLocationCount('all')})</option>
              {['Remote', 'Americas', 'Europe', 'Asia Pacific', 'Middle East & Africa'].map(region => {
                const regionCountries = GLOBAL_COUNTRIES.filter(c => c.region === region);
                return (
                  <optgroup key={region} label={region}>
                    {regionCountries.map(country => {
                      const count = getLocationCount(country.id);
                      return (
                        <option key={country.id} value={country.id}>
                          {country.name} {count > 0 ? `(${count})` : ''}
                        </option>
                      );
                    })}
                  </optgroup>
                );
              })}
            </select>
          </div>
        </div>

        {/* Role Type Filter Bar (Intern vs New Grad) */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          paddingTop: '6px',
          borderTop: '1px solid var(--gray-100)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--gray-600)' }}>Role Type:</span>
            
            <button
              type="button"
              onClick={() => setRoleLevelFilter('all')}
              style={{
                padding: '5px 12px',
                borderRadius: '16px',
                fontSize: '12px',
                fontWeight: 700,
                border: roleLevelFilter === 'all' ? '1.5px solid var(--primary-navy)' : '1px solid var(--gray-300)',
                backgroundColor: roleLevelFilter === 'all' ? 'var(--primary-navy)' : 'var(--bg-white)',
                color: roleLevelFilter === 'all' ? 'white' : 'var(--gray-700)',
                cursor: 'pointer',
                transition: 'all 0.1s ease'
              }}
            >
              All Types ({roleCounts.all})
            </button>

            <button
              type="button"
              onClick={() => setRoleLevelFilter('intern')}
              style={{
                padding: '5px 12px',
                borderRadius: '16px',
                fontSize: '12px',
                fontWeight: 700,
                border: roleLevelFilter === 'intern' ? '1.5px solid #2563eb' : '1px solid var(--gray-300)',
                backgroundColor: roleLevelFilter === 'intern' ? '#2563eb' : 'var(--bg-white)',
                color: roleLevelFilter === 'intern' ? 'white' : '#1d4ed8',
                cursor: 'pointer',
                transition: 'all 0.1s ease'
              }}
            >
              Internships Only ({roleCounts.intern})
            </button>

            <button
              type="button"
              onClick={() => setRoleLevelFilter('new_grad')}
              style={{
                padding: '5px 12px',
                borderRadius: '16px',
                fontSize: '12px',
                fontWeight: 700,
                border: roleLevelFilter === 'new_grad' ? '1.5px solid #059669' : '1px solid var(--gray-300)',
                backgroundColor: roleLevelFilter === 'new_grad' ? '#059669' : 'var(--bg-white)',
                color: roleLevelFilter === 'new_grad' ? 'white' : '#047857',
                cursor: 'pointer',
                transition: 'all 0.1s ease'
              }}
            >
              New Grad Only ({roleCounts.new_grad})
            </button>

            <button
              type="button"
              onClick={() => setRoleLevelFilter('experienced')}
              style={{
                padding: '5px 12px',
                borderRadius: '16px',
                fontSize: '12px',
                fontWeight: 700,
                border: roleLevelFilter === 'experienced' ? '1.5px solid #b45309' : '1px solid var(--gray-300)',
                backgroundColor: roleLevelFilter === 'experienced' ? '#b45309' : 'var(--bg-white)',
                color: roleLevelFilter === 'experienced' ? 'white' : '#b45309',
                cursor: 'pointer',
                transition: 'all 0.1s ease'
              }}
            >
              Experienced / Industry ({roleCounts.experienced})
            </button>
          </div>


          {(roleLevelFilter !== 'all' || selectedLocation !== 'all' || selectedCompanyId !== null) && (
            <button
              type="button"
              onClick={() => {
                setRoleLevelFilter('all');
                setSelectedLocation('all');
                setSelectedCompanyId(null);
              }}
              style={{
                fontSize: '11.5px',
                color: 'var(--accent-crimson)',
                background: 'none',
                border: 'none',
                fontWeight: 600,
                cursor: 'pointer',
                textDecoration: 'underline'
              }}
            >
              Reset Filters
            </button>
          )}
        </div>

        {/* Search Bar Input */}
        <div style={{ position: 'relative' }}>
          <Search size={15} color="var(--gray-400)" style={{ position: 'absolute', left: '12px', top: '10px' }} />
          <input
            type="text"
            className="form-input"
            placeholder="Search by role title, team, technologies (e.g. Distributed Systems, Java, C++, eBPF)..."
            value={searchQuery}
            onChange={e => onSearchChange(e.target.value)}
            style={{ paddingLeft: '36px', fontSize: '13px', height: '36px' }}
          />
        </div>
      </div>

      {/* Postings Results Feed */}
      <div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px', fontSize: '12.5px', color: 'var(--gray-500)' }}>
          <span>Showing {filteredPostings.length} opportunities</span>
          <span>Sorted by discovery time (most recent first)</span>
        </div>

        {filteredPostings.length === 0 ? (
          <div className="card-surface" style={{ textAlign: 'center', padding: '60px 20px' }}>
            <Filter size={36} color="var(--gray-400)" style={{ margin: '0 auto 12px' }} />
            <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--primary-navy)', marginBottom: '6px' }}>
              No opportunities found matching these filters.
            </h3>
            <p style={{ fontSize: '13.5px', color: 'var(--gray-600)', maxWidth: '420px', margin: '0 auto 16px' }}>
              Try adjusting your search terms, clearing company filters, or checking your Preferences.
            </p>
            <button
              className="btn-secondary btn-sm"
              onClick={() => {
                setStatusFilter('all');
                setSelectedCompanyId(null);
                setSelectedLocation('all');
                onSearchChange('');
              }}
            >
              Clear All Filters
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {filteredPostings.map(posting => (
              <div
                key={posting.id}
                className="opportunity-feed-card"
                onClick={() => onSelectPosting(posting, 'matcher')}
                style={{ cursor: 'pointer' }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '16px' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                      {posting.status === 'new' && <span className="badge-new">NEW</span>}
                      <span style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--primary-navy)' }}>
                        {posting.company_name}
                      </span>
                      <span style={{ fontSize: '11px', color: 'var(--gray-500)' }}>
                        • First seen {posting.first_seen_at}
                      </span>
                      {posting.relevant === false && (
                        <span style={{ fontSize: '10px', fontWeight: 800, color: '#991b1b', background: '#fee2e2', border: '1px solid #fecaca', padding: '2px 7px', borderRadius: '4px', letterSpacing: '0.4px' }}>IRRELEVANT</span>
                      )}
                      {posting.status === 'reviewed' && (
                        <span className="badge-tag-cream" style={{ fontSize: '10.5px' }}>INTERESTED</span>
                      )}
                      {posting.status === 'needs_review' && (
                        <span style={{ fontSize: '10px', fontWeight: 800, color: '#b45309', background: '#fef3c7', border: '1px solid #fde68a', padding: '2px 7px', borderRadius: '4px', letterSpacing: '0.4px' }}>NEEDS REVIEW</span>
                      )}
                      {posting.status === 'applied' && (
                        <span className="badge-tag" style={{ fontSize: '10.5px', backgroundColor: 'var(--color-success-bg)', color: 'var(--color-success)', borderColor: 'var(--color-success-border)' }}>APPLIED</span>
                      )}
                    </div>

                    <h3 style={{ fontSize: '17px', fontWeight: 700, color: 'var(--gray-900)', marginBottom: '8px' }}>
                      {posting.title}
                    </h3>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '12px' }}>
                      <span className="badge-tag">{posting.team}</span>
                      <span className="badge-tag">{typeof posting.location === 'string' ? posting.location : (posting.location as any)?.name || 'Multiple Locations'}</span>
                      {posting.stipend_estimate && (
                        <span className="badge-tag-navy">{posting.stipend_estimate}</span>
                      )}
                      {posting.deadline && (
                        <span className="badge-tag" style={{ color: 'var(--color-warning)' }}>
                          Deadline: {posting.deadline}
                        </span>
                      )}
                    </div>

                    {posting.classification_rationale && (
                      <div style={{
                        backgroundColor: 'var(--bg-warm-cream-tint)',
                        border: '1px solid var(--bg-warm-cream-border)',
                        borderRadius: 'var(--border-radius-sm)',
                        padding: '8px 12px',
                        fontSize: '12px',
                        color: '#784c00',
                        lineHeight: 1.4,
                        marginBottom: '10px'
                      }}>
                        <strong>Why it fits:</strong> {posting.classification_rationale}
                      </div>
                    )}
                  </div>

                  {/* Right Score Pill */}
                  <div style={{ textAlign: 'right', flexShrink: 0 }}>
                    <div className="match-score-pill">
                      {posting.relevance_score || 95}% Fit
                    </div>
                  </div>
                </div>

                {/* Actions Row */}
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  borderTop: '1px solid var(--gray-150)',
                  paddingTop: '10px',
                  marginTop: '4px'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button
                      className="btn-accent btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectPosting(posting, 'matcher');
                      }}
                    >
                      <Sparkles size={13} />
                      <span>Interested (Match)</span>
                    </button>

                    <button
                      className="btn-ghost btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectPosting(posting, 'jd');
                      }}
                    >
                      View JD
                    </button>

                    <button
                      className="btn-ghost btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectPosting(posting, 'application');
                      }}
                    >
                      Application Tracker
                    </button>
                  </div>

                  <a
                    href={posting.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={e => e.stopPropagation()}
                    style={{
                      fontSize: '11.5px',
                      color: 'var(--gray-600)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      textDecoration: 'none',
                      fontWeight: 500
                    }}
                  >
                    <span>Official ATS Portal</span>
                    <ExternalLink size={11} />
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
