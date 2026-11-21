import React, { useState, useEffect } from 'react';
import {
  Radio,
  Zap,
  Send,
  Calendar,
  Sparkles,
  Plus,
  Layers,
  ArrowRight,
  SlidersHorizontal,
  Globe,
  AlertTriangle
} from 'lucide-react';
import { UserProfile, Posting, Application, AppRoute, PostingStatus, UserPreferences } from '../../types';
import { ArgusDataService } from '../../services/api';
import { GLOBAL_COUNTRIES } from '../../data/countries';
import { isInternPosting, isNewGradPosting, isExperiencedPosting } from '../opportunities/OpportunitiesView';


interface DashboardViewProps {
  currentUser: UserProfile;
  postings: Posting[];
  applications: Application[];
  profileCompletion: { percentage: number; checklist: { name: string; completed: boolean; link: string }[] };
  onNavigate: (route: AppRoute) => void;
  onSelectPosting: (posting: Posting, tab?: 'jd' | 'matcher' | 'application') => void;
  onStatusChange: (postingId: number, newStatus: PostingStatus) => void;
}

const getCompanyLogoClass = (name: string) => {
  const key = name.toLowerCase().replace(/\s+/g, '');
  const map: Record<string, string> = {
    google: 'company-logo-google',
    stripe: 'company-logo-stripe',
    amazon: 'company-logo-amazon',
    microsoft: 'company-logo-microsoft',
    'goldmansachs': 'company-logo-goldman',
    'jpmorganchase': 'company-logo-jpmorgan',
    citadel: 'company-logo-citadel',
  };
  return map[key] || 'company-logo-default';
};

const getTimeAgo = (dateStr: string) => {
  if (!dateStr) return 'Recently';
  const d = new Date(dateStr);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  if (isNaN(diffMs)) return 'Recently';
  const diffH = Math.floor(diffMs / (1000 * 60 * 60));
  if (diffH < 1) return 'Just now';
  if (diffH < 24) return `${diffH}h ago`;
  const diffD = Math.floor(diffH / 24);
  return `${diffD}d ago`;
};

export const filterPostingByPreferences = (
  p: Posting,
  preferences?: UserPreferences,
  activeRoleLevelOverride?: 'all' | 'intern' | 'new_grad' | 'experienced',
  includeIrrelevant: boolean = false
): boolean => {
  if (!includeIrrelevant && !p.relevant) return false;

  // 1. Role level filter
  const roleLevel = activeRoleLevelOverride || preferences?.role_level || 'all';
  if (roleLevel === 'intern' && !isInternPosting(p)) return false;
  if (roleLevel === 'new_grad' && !isNewGradPosting(p)) return false;
  if (roleLevel === 'experienced' && !isExperiencedPosting(p)) return false;

  // Target roles pills
  const targetRoles = preferences?.target_roles;
  if (targetRoles && targetRoles.length > 0 && roleLevel === 'all') {
    const wantsIntern = targetRoles.includes('Internships');
    const wantsNewGrad = targetRoles.includes('New Grad');
    const wantsExp = targetRoles.includes('Experienced');
    if (!(wantsIntern && wantsNewGrad && wantsExp)) {
      const isInt = isInternPosting(p);
      const isNG = isNewGradPosting(p);
      const isExp = isExperiencedPosting(p);
      const matched = (wantsIntern && isInt) || (wantsNewGrad && isNG) || (wantsExp && isExp);
      if (!matched) return false;
    }
  }

  // 2. Location filter
  const targetLocations = preferences?.locations;
  if (targetLocations && targetLocations.length > 0) {
    const isAllLoc = targetLocations.some(l => ['all', 'all global locations', 'any'].includes(l.toLowerCase()));
    if (!isAllLoc) {
      const locStr = typeof p.location === 'string' ? p.location : (p.location as any)?.name || '';
      const text = `${locStr} ${p.title || ''}`.toLowerCase();

      const matchesAnyLocation = targetLocations.some(loc => {
        const locLower = loc.toLowerCase().trim();
        if (!locLower) return false;
        if (text.includes(locLower)) return true;
        const country = GLOBAL_COUNTRIES.find(c => c.name.toLowerCase() === locLower || c.id.toLowerCase() === locLower);
        if (country && country.keywords) {
          return country.keywords.some(k => {
            if (k.length <= 3) return new RegExp(`\\b${k}\\b`, 'i').test(text);
            return text.includes(k);
          });
        }
        return false;
      });

      if (!matchesAnyLocation) return false;
    }
  }

  // 3. Target company filter
  const targetCompanyIds = preferences?.target_company_ids;
  if (targetCompanyIds && targetCompanyIds.length > 0) {
    if (!targetCompanyIds.includes(p.company_id)) {
      return false;
    }
  }

  return true;
};

export const DashboardView: React.FC<DashboardViewProps> = ({
  currentUser,
  postings,
  applications,
  onNavigate,
  onSelectPosting
}) => {
  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 18) return 'Good afternoon';
    return 'Good evening';
  };

  const firstName = currentUser.full_name?.trim().split(' ')[0] || 'there';
  const [activeRoleLevel, setActiveRoleLevel] = useState<'all' | 'intern' | 'new_grad' | 'experienced'>(
    currentUser.preferences?.role_level || 'all'
  );
  const [includeIrrelevant, setIncludeIrrelevant] = useState<boolean>(false);
  const [companyHealthList, setCompanyHealthList] = useState<any[]>([]);

  useEffect(() => {
    ArgusDataService.getCompanyHealth().then(data => {
      if (Array.isArray(data)) {
        setCompanyHealthList(data);
      }
    });
  }, []);

  const unhealthyCompanies = companyHealthList.filter(
    c => (c.consecutive_failures && c.consecutive_failures >= 2) || (c.last_status && c.last_status !== 'success')
  );

  const handleQuickSwitchRoleLevel = (lvl: 'all' | 'intern' | 'new_grad' | 'experienced') => {
    setActiveRoleLevel(lvl);
    let newTargetRoles = ['Internships', 'New Grad'];
    if (lvl === 'intern') newTargetRoles = ['Internships'];
    else if (lvl === 'new_grad') newTargetRoles = ['New Grad'];
    else if (lvl === 'experienced') newTargetRoles = ['Experienced'];

    const currentPref: UserPreferences = currentUser.preferences || {
      target_company_ids: [],
      preferred_roles: [],
      focus_areas: [],
      locations: [],
      email_notifications_enabled: true,
      notification_email: currentUser.email
    };
    ArgusDataService.savePreferences({
      ...currentPref,
      role_level: lvl,
      target_roles: newTargetRoles
    });
  };

  // Derived real data strictly from state filtered by active user preferences
  const newRelevantPostings = postings.filter(p => p.status === 'new' && filterPostingByPreferences(p, currentUser.preferences, activeRoleLevel, includeIrrelevant));
  const matchesCount = postings.filter(p => (p.status === 'reviewed' || p.status === 'applied') && filterPostingByPreferences(p, currentUser.preferences, activeRoleLevel, false)).length;
  const activeApplications = applications.filter(a => a.stage === 'applied' || a.stage === 'oa' || a.stage === 'interview' || a.stage === 'offer');
  const interviewCount = applications.filter(a => a.stage === 'interview').length;

  const topSkills = currentUser.skills?.slice(0, 10).map(s => s.name) || [];

  // Generate real dynamic activities based on actual user and posting events
  const generateActivities = () => {
    const activities: { text: string; time: string; type: 'posting' | 'match' | 'app' | 'project' }[] = [];

    // Applications activity
    applications.slice(0, 3).forEach(app => {
      const comp = app.posting?.company_name || 'Target Company';
      activities.push({
        text: `Application tracked: ${comp} (${app.stage})`,
        time: getTimeAgo(app.updated_at || app.applied_date || ''),
        type: 'app'
      });
    });

    // Recent new postings activity matching user preferences
    postings.filter(p => filterPostingByPreferences(p, currentUser.preferences, activeRoleLevel)).slice(0, 3).forEach(p => {
      activities.push({
        text: `New relevant posting: ${p.company_name} - ${p.title}`,
        time: getTimeAgo(p.first_seen_at),
        type: 'posting'
      });
    });

    // User project additions
    (currentUser.projects || []).slice(0, 2).forEach(proj => {
      activities.push({
        text: `Project added to ground-truth: ${proj.name}`,
        time: 'Portfolio',
        type: 'project'
      });
    });

    return activities.slice(0, 4);
  };

  const dynamicActivities = generateActivities();

  const metricCards = [
    {
      value: newRelevantPostings.length,
      label: 'New relevant postings',
      icon: Radio,
      color: 'var(--primary)',
      route: 'opportunities' as AppRoute
    },
    {
      value: matchesCount,
      label: 'Matches generated',
      icon: Zap,
      color: 'var(--color-warning)',
      route: 'opportunities' as AppRoute
    },
    {
      value: activeApplications.length,
      label: 'Applications submitted',
      icon: Send,
      color: 'var(--color-success)',
      route: 'applications' as AppRoute
    },
    {
      value: interviewCount,
      label: 'Interviews scheduled',
      icon: Calendar,
      color: '#6366f1',
      route: 'applications' as AppRoute
    }
  ];

  return (
    <div>
      {/* ── Greeting Header ── */}
      <div style={{ marginBottom: '24px' }}>
        <h1 className="page-title" style={{ fontSize: '26px' }}>
          {getGreeting()}, {firstName}
        </h1>
        <p className="page-subtitle">
          Here's what's new with your job search.
        </p>
      </div>

      {/* ── ATS Endpoint Health Warning Banner ── */}
      {unhealthyCompanies.length > 0 && (
        <div style={{
          backgroundColor: '#fffbeb',
          border: '1px solid #fde68a',
          borderRadius: 'var(--border-radius-md)',
          padding: '12px 18px',
          marginBottom: '20px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <AlertTriangle size={18} color="#d97706" />
            <span style={{ fontSize: '13.5px', color: '#92400e' }}>
              <strong>{unhealthyCompanies.length} ATS endpoints</strong> reporting warnings or 0 jobs for consecutive runs ({unhealthyCompanies.slice(0, 3).map(c => c.company_name).join(', ')}{unhealthyCompanies.length > 3 ? '...' : ''}).
            </span>
          </div>
          <button
            className="btn-ghost btn-sm"
            onClick={() => onNavigate('preferences')}
            style={{ color: '#b45309', fontSize: '12px', fontWeight: 600, padding: '4px 8px' }}
          >
            Review Status →
          </button>
        </div>
      )}

      {/* ── Active Differential Preferences & 1-Click Stage Switcher ── */}
      <div style={{
        backgroundColor: 'var(--bg-white)',
        border: '1.5px solid var(--gray-200)',
        borderRadius: 'var(--border-radius-md)',
        padding: '16px 20px',
        marginBottom: '28px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '16px',
        boxShadow: 'var(--shadow-xs)',
        borderLeft: '4px solid var(--primary-navy)'
      }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <SlidersHorizontal size={16} color="var(--primary-navy)" />
            <span style={{ fontSize: '13.5px', fontWeight: 800, color: 'var(--primary-navy)' }}>
              Active Career Filters:
            </span>
            <span style={{
              fontSize: '12px',
              fontWeight: 700,
              padding: '2px 8px',
              borderRadius: '12px',
              backgroundColor: activeRoleLevel === 'intern' ? '#eff6ff' : activeRoleLevel === 'new_grad' ? '#ecfdf5' : activeRoleLevel === 'experienced' ? '#fffbeb' : 'var(--gray-100)',
              color: activeRoleLevel === 'intern' ? '#1d4ed8' : activeRoleLevel === 'new_grad' ? '#047857' : activeRoleLevel === 'experienced' ? '#b45309' : 'var(--gray-800)',
              border: '1px solid currentColor'
            }}>
              {activeRoleLevel === 'intern' ? 'Internships Only' : activeRoleLevel === 'new_grad' ? 'New Grad Only' : activeRoleLevel === 'experienced' ? 'Experienced / Industry' : 'All Levels'}
            </span>
            <span style={{ fontSize: '12px', color: 'var(--gray-400)' }}>•</span>
            <span style={{ fontSize: '12px', color: 'var(--gray-700)', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <Globe size={13} color="var(--gray-500)" />
              {currentUser.preferences?.locations?.length
                ? `${currentUser.preferences.locations.slice(0, 3).join(', ')}${currentUser.preferences.locations.length > 3 ? ` +${currentUser.preferences.locations.length - 3} more` : ''}`
                : 'All Countries / Global'}
            </span>
          </div>
          <p style={{ fontSize: '12px', color: 'var(--gray-500)', margin: 0 }}>
            Argus filters incoming career page postings and alerts you based on this stage and locations.
          </p>
        </div>

        {/* 1-Click Career Level Switcher Buttons */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '11.5px', fontWeight: 700, color: 'var(--gray-500)' }}>Quick Switch:</span>
          {[
            { id: 'all', label: 'All Levels' },
            { id: 'intern', label: 'Intern' },
            { id: 'new_grad', label: 'New Grad' },
            { id: 'experienced', label: 'Experienced' }
          ].map(lvl => (
            <button
              key={lvl.id}
              type="button"
              onClick={() => handleQuickSwitchRoleLevel(lvl.id as any)}
              style={{
                fontSize: '11.5px',
                fontWeight: activeRoleLevel === lvl.id ? 700 : 500,
                padding: '4px 10px',
                borderRadius: '14px',
                border: activeRoleLevel === lvl.id ? '1.5px solid var(--primary-navy)' : '1px solid var(--gray-300)',
                backgroundColor: activeRoleLevel === lvl.id ? 'var(--primary-navy)' : 'var(--bg-white)',
                color: activeRoleLevel === lvl.id ? 'white' : 'var(--gray-700)',
                cursor: 'pointer',
                transition: 'all 0.1s ease'
              }}
            >
              {lvl.label}
            </button>
          ))}

          <button
            type="button"
            onClick={() => onNavigate('preferences')}
            className="btn-secondary"
            style={{ fontSize: '11.5px', padding: '4px 10px', marginLeft: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}
          >
            <span>Change Filters</span>
            <ArrowRight size={12} />
          </button>
        </div>
      </div>

      {/* ── 4 Top Stat Cards ── */}

      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(4, 1fr)',
        gap: '16px',
        marginBottom: '32px'
      }}>
        {metricCards.map((card, i) => {
          const Icon = card.icon;
          return (
            <div
              key={i}
              className="metric-card"
              style={{ cursor: 'pointer', paddingLeft: '24px' }}
              onClick={() => onNavigate(card.route)}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                <div style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '8px',
                  background: `${card.color}15`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}>
                  <Icon size={16} color={card.color} />
                </div>
              </div>
              <div className="metric-value" style={{ color: 'var(--gray-900)' }}>
                {card.value}
              </div>
              <div className="metric-trend">{card.label}</div>
            </div>
          );
        })}
      </div>

      {/* ── Main Content: Two Columns ── */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: '1.6fr 1fr',
        gap: '24px',
        alignItems: 'start'
      }}>
        {/* Left Column: Latest Relevant Postings */}
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <h2 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--gray-900)' }}>
                {includeIrrelevant ? 'All Ingested Postings' : 'Latest Relevant Postings'}
              </h2>
              <button
                className="btn-ghost btn-sm"
                onClick={() => setIncludeIrrelevant(!includeIrrelevant)}
                style={{
                  fontSize: '11.5px',
                  padding: '3px 9px',
                  borderRadius: '12px',
                  background: includeIrrelevant ? 'rgba(239, 68, 68, 0.1)' : 'var(--gray-100)',
                  color: includeIrrelevant ? '#b91c1c' : 'var(--gray-600)',
                  fontWeight: 600,
                  border: '1px solid ' + (includeIrrelevant ? 'rgba(239, 68, 68, 0.2)' : 'var(--gray-200)')
                }}
                title={includeIrrelevant ? "Click to show only relevant postings" : "Click to view postings flagged as irrelevant"}
              >
                {includeIrrelevant ? 'Showing Irrelevant' : 'Show Irrelevant'}
              </button>
            </div>
            {newRelevantPostings.length > 0 && (
              <button
                className="btn-ghost btn-sm"
                onClick={() => onNavigate('opportunities')}
                style={{ fontSize: '13px', color: 'var(--primary)', fontWeight: 600 }}
              >
                View all →
              </button>
            )}
          </div>

          {newRelevantPostings.length === 0 ? (
            <div className="card-surface" style={{ textAlign: 'center', padding: '52px 24px' }}>
              <div style={{
                width: '48px',
                height: '48px',
                borderRadius: '50%',
                background: 'rgba(173, 40, 49, 0.08)',
                color: 'var(--primary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 16px'
              }}>
                <Sparkles size={24} />
              </div>
              <h3 style={{ fontSize: '16px', fontWeight: 700, color: 'var(--gray-900)', marginBottom: '6px' }}>
                No new postings yet
              </h3>
              <p style={{ fontSize: '13.5px', color: 'var(--gray-500)', maxWidth: '380px', margin: '0 auto 20px', lineHeight: 1.5 }}>
                Argus monitors official company career pages. When new postings matching your criteria appear, they will show up here.
              </p>
              <div style={{ display: 'flex', justifyContent: 'center', gap: '14px', marginTop: '6px' }}>
                <button
                  className="btn btn-primary"
                  onClick={() => onNavigate('preferences')}
                  style={{ borderRadius: 'var(--border-radius-full)', padding: '11px 24px', fontSize: '14.5px' }}
                >
                  Configure Target Companies
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={() => onNavigate('opportunities')}
                  style={{ borderRadius: 'var(--border-radius-full)', padding: '11px 24px', fontSize: '14.5px' }}
                >
                  Browse All Jobs
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {newRelevantPostings.slice(0, 5).map(posting => (
                <div
                  key={posting.id}
                  className="opportunity-feed-card"
                  onClick={() => onSelectPosting(posting, 'matcher')}
                  style={{ padding: '18px 20px', marginBottom: 0 }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '14px' }}>
                    <div style={{ display: 'flex', gap: '14px', alignItems: 'flex-start', flex: 1 }}>
                      <div className={`company-logo ${getCompanyLogoClass(posting.company_name)}`}
                        style={{ borderRadius: 'var(--border-radius-sm)', marginTop: '2px' }}>
                        {posting.company_name.charAt(0)}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--gray-900)', marginBottom: '3px' }}>
                          {posting.title}
                        </div>
                        <div style={{ fontSize: '13px', color: 'var(--gray-500)', marginBottom: '8px' }}>
                          {posting.company_name} · {typeof posting.location === 'string' ? posting.location : (posting.location as any)?.name || 'Multiple Locations'}
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                          {posting.relevant === false && (
                            <span
                              className="badge-tag"
                              style={{
                                fontSize: '11px',
                                padding: '2px 8px',
                                backgroundColor: '#fee2e2',
                                color: '#991b1b',
                                border: '1px solid #fecaca',
                                fontWeight: 600
                              }}
                              title="Flagged as irrelevant by classifier (role or location mismatch)"
                            >
                              Irrelevant: Role/Location Mismatch
                            </span>
                          )}
                          {posting.team && (
                            <span className="badge-tag" style={{ fontSize: '11px', padding: '2px 8px' }}>
                              {posting.team}
                            </span>
                          )}
                          {posting.required_skills?.slice(0, 3).map((skill, i) => (
                            <span key={i} className="badge-tag" style={{ fontSize: '11px', padding: '2px 8px' }}>
                              {skill}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '8px', flexShrink: 0 }}>
                      <span style={{ fontSize: '11.5px', color: 'var(--gray-400)' }}>
                        {getTimeAgo(posting.first_seen_at)}
                      </span>
                      <button
                        className="btn-primary btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectPosting(posting, 'matcher');
                        }}
                        style={{
                          fontSize: '12px',
                          padding: '5px 14px',
                          borderRadius: 'var(--border-radius-full)'
                        }}
                      >
                        <span>Interested</span>
                        <ArrowRight size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right Column: Top Skills & Recent Activity */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {/* Top Skills Card */}
          <div className="card-surface" style={{ padding: '22px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
              <h3 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--gray-900)' }}>
                Your Top Skills
              </h3>
              {topSkills.length > 0 && (
                <button
                  className="btn-ghost btn-sm"
                  onClick={() => onNavigate('profile_skills')}
                  style={{ fontSize: '12px', color: 'var(--primary)', fontWeight: 600, padding: 0 }}
                >
                  View all →
                </button>
              )}
            </div>

            {topSkills.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '16px 0' }}>
                <p style={{ fontSize: '13px', color: 'var(--gray-500)', marginBottom: '12px' }}>
                  No skills entered yet. Adding your skills allows Argus to ground JD matches in your real capabilities.
                </p>
                <button
                  className="btn-outline-primary btn-sm"
                  onClick={() => onNavigate('profile_skills')}
                  style={{ borderRadius: 'var(--border-radius-full)', fontSize: '12px' }}
                >
                  <Plus size={13} />
                  <span>Add Skills</span>
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {topSkills.map((skill, i) => (
                  <span
                    key={i}
                    className="badge-tag"
                    style={{
                      fontSize: '12px',
                      padding: '5px 12px',
                      borderRadius: 'var(--border-radius-full)',
                      fontWeight: 500
                    }}
                  >
                    {skill}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Recent Activity Card */}
          <div className="card-surface" style={{ padding: '22px' }}>
            <h3 style={{ fontSize: '15px', fontWeight: 700, color: 'var(--gray-900)', marginBottom: '16px' }}>
              Recent Activity
            </h3>

            {dynamicActivities.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '16px 0' }}>
                <p style={{ fontSize: '13px', color: 'var(--gray-500)' }}>
                  No activity recorded yet. Explore opportunities or add portfolio projects to see updates.
                </p>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                {dynamicActivities.map((item, i) => {
                  const dotColor =
                    item.type === 'posting' ? 'var(--primary)' :
                      item.type === 'app' ? 'var(--color-success)' :
                        item.type === 'match' ? 'var(--color-warning)' :
                          '#6366f1';

                  return (
                    <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
                      <div style={{
                        width: '7px',
                        height: '7px',
                        borderRadius: '50%',
                        backgroundColor: dotColor,
                        marginTop: '6px',
                        flexShrink: 0
                      }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '13px', color: 'var(--gray-800)', lineHeight: 1.4, wordBreak: 'break-word' }}>
                          {item.text}
                        </div>
                        <div style={{ fontSize: '11px', color: 'var(--gray-400)', marginTop: '2px' }}>
                          {item.time}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Quick Portfolio Ground Truth Action */}
          {(currentUser.projects || []).length === 0 && (
            <div className="card-surface" style={{ padding: '18px 20px', borderLeft: '3px solid var(--primary)', backgroundColor: 'var(--primary-surface)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                <Layers size={16} color="var(--primary)" />
                <span style={{ fontSize: '13.5px', fontWeight: 700, color: 'var(--primary-dark)' }}>
                  Ground-Truth Portfolio
                </span>
              </div>
              <p style={{ fontSize: '12.5px', color: 'var(--gray-700)', lineHeight: 1.4, marginBottom: '10px' }}>
                Add your real engineering projects (NioFlow, CloudWeave, etc.) so Argus never invents evidence when matching JDs.
              </p>
              <button
                className="btn-primary btn-sm"
                onClick={() => onNavigate('profile_projects')}
                style={{ fontSize: '12px', padding: '4px 12px', borderRadius: 'var(--border-radius-full)' }}
              >
                <span>Add Projects</span>
                <ArrowRight size={12} />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
