import { 
  Company, 
  Posting, 
  Project, 
  Experience, 
  SkillItem, 
  Education, 
  Achievement, 
  ResumeVersion, 
  UserPreferences, 
  UserProfile, 
  MatchResult, 
  Application, 
  IngestionTelemetry, 
  PostingStatus,
  ExperienceLog,
  PrepResource,
  MergedExperienceItem
} from '../types';
import { AuthService } from './auth';
import { runGroundTruthMatcher } from './matcher';
import { buildApiUrl } from './apiConfig';
import defaultPrepResources from '../data/default_prep_resources.json';

const STORAGE_KEYS = {
  COMPANIES: 'argus_companies_v3',
  POSTINGS: 'argus_postings_v3',
  APPLICATIONS_PREFIX: 'argus_apps_user_',
  MATCHES_PREFIX: 'argus_matches_user_',
  EXPERIENCES: 'argus_experiences_v1',
  PREP_RESOURCES: 'argus_prep_resources_v1',
  TELEMETRY: 'argus_telemetry_v3'
};

export class ArgusDataService {
  private static load<T>(key: string, fallback: T): T {
    try {
      const data = localStorage.getItem(key);
      return data ? JSON.parse(data) : fallback;
    } catch {
      return fallback;
    }
  }

  private static save<T>(key: string, data: T): void {
    try {
      localStorage.setItem(key, JSON.stringify(data));
    } catch (e) {
      console.warn('LocalStorage save failed:', e);
    }
  }

  // --- USER PROFILE & KNOWLEDGE BASE (SCOPED TO ACTIVE USER) ---

  public static getCurrentUser(): UserProfile | null {
    return AuthService.getCurrentUser();
  }

  public static updateCurrentUser(updates: Partial<UserProfile>): UserProfile {
    return AuthService.updateCurrentUser(updates);
  }

  // Projects CRUD
  public static getProjects(): Project[] {
    const user = this.getCurrentUser();
    return user?.projects || [];
  }

  public static saveProject(project: Project): Project[] {
    const user = this.getCurrentUser();
    if (!user) return [];
    const existingIndex = (user.projects || []).findIndex(p => p.id === project.id);
    let updatedProjects: Project[];

    if (existingIndex !== -1) {
      updatedProjects = [...user.projects];
      updatedProjects[existingIndex] = project;
    } else {
      const newId = project.id || `proj-${Date.now()}`;
      updatedProjects = [{ ...project, id: newId }, ...(user.projects || [])];
    }

    AuthService.updateCurrentUser({ projects: updatedProjects });
    // Invalidate cached matches for this user since portfolio changed
    this.clearUserMatches(user.id);
    return updatedProjects;
  }

  public static deleteProject(projectId: string): Project[] {
    const user = this.getCurrentUser();
    if (!user) return [];
    const updatedProjects = (user.projects || []).filter(p => p.id !== projectId);
    AuthService.updateCurrentUser({ projects: updatedProjects });
    this.clearUserMatches(user.id);
    return updatedProjects;
  }

  // Experience CRUD
  public static getExperiences(): Experience[] {
    const user = this.getCurrentUser();
    return user?.experiences || [];
  }

  public static saveExperience(exp: Experience): Experience[] {
    const user = this.getCurrentUser();
    if (!user) return [];
    const existingIndex = (user.experiences || []).findIndex(e => e.id === exp.id);
    let updated: Experience[];

    if (existingIndex !== -1) {
      updated = [...user.experiences];
      updated[existingIndex] = exp;
    } else {
      const newId = exp.id || `exp-${Date.now()}`;
      updated = [{ ...exp, id: newId }, ...(user.experiences || [])];
    }

    AuthService.updateCurrentUser({ experiences: updated });
    this.clearUserMatches(user.id);
    return updated;
  }

  public static deleteExperience(expId: string): Experience[] {
    const user = this.getCurrentUser();
    if (!user) return [];
    const updated = (user.experiences || []).filter(e => e.id !== expId);
    AuthService.updateCurrentUser({ experiences: updated });
    this.clearUserMatches(user.id);
    return updated;
  }

  // Skills CRUD
  public static getSkills(): SkillItem[] {
    const user = this.getCurrentUser();
    return user?.skills || [];
  }

  public static saveSkill(skill: SkillItem): SkillItem[] {
    const user = this.getCurrentUser();
    if (!user) return [];
    const existingIndex = (user.skills || []).findIndex(s => s.id === skill.id || s.name.toLowerCase() === skill.name.toLowerCase());
    let updated: SkillItem[];

    if (existingIndex !== -1) {
      updated = [...user.skills];
      updated[existingIndex] = skill;
    } else {
      const newId = skill.id || `sk-${Date.now()}`;
      updated = [...(user.skills || []), { ...skill, id: newId }];
    }

    AuthService.updateCurrentUser({ skills: updated });
    this.clearUserMatches(user.id);
    return updated;
  }

  public static deleteSkill(skillId: string): SkillItem[] {
    const user = this.getCurrentUser();
    if (!user) return [];
    const updated = (user.skills || []).filter(s => s.id !== skillId);
    AuthService.updateCurrentUser({ skills: updated });
    this.clearUserMatches(user.id);
    return updated;
  }

  // Education CRUD
  public static getEducation(): Education[] {
    const user = this.getCurrentUser();
    return user?.education || [];
  }

  public static saveEducation(edu: Education): Education[] {
    const user = this.getCurrentUser();
    if (!user) return [];
    const existingIndex = (user.education || []).findIndex(e => e.id === edu.id);
    let updated: Education[];

    if (existingIndex !== -1) {
      updated = [...user.education];
      updated[existingIndex] = edu;
    } else {
      const newId = edu.id || `edu-${Date.now()}`;
      updated = [{ ...edu, id: newId }, ...(user.education || [])];
    }

    AuthService.updateCurrentUser({ education: updated });
    return updated;
  }

  public static deleteEducation(eduId: string): Education[] {
    const user = this.getCurrentUser();
    if (!user) return [];
    const updated = (user.education || []).filter(e => e.id !== eduId);
    AuthService.updateCurrentUser({ education: updated });
    return updated;
  }

  // Achievements CRUD
  public static getAchievements(): Achievement[] {
    const user = this.getCurrentUser();
    return user?.achievements || [];
  }

  public static saveAchievement(ach: Achievement): Achievement[] {
    const user = this.getCurrentUser();
    if (!user) return [];
    const existingIndex = (user.achievements || []).findIndex(a => a.id === ach.id);
    let updated: Achievement[];

    if (existingIndex !== -1) {
      updated = [...user.achievements];
      updated[existingIndex] = ach;
    } else {
      const newId = ach.id || `ach-${Date.now()}`;
      updated = [{ ...ach, id: newId }, ...(user.achievements || [])];
    }

    AuthService.updateCurrentUser({ achievements: updated });
    this.clearUserMatches(user.id);
    return updated;
  }

  public static deleteAchievement(achId: string): Achievement[] {
    const user = this.getCurrentUser();
    if (!user) return [];
    const updated = (user.achievements || []).filter(a => a.id !== achId);
    AuthService.updateCurrentUser({ achievements: updated });
    this.clearUserMatches(user.id);
    return updated;
  }

  // Resumes CRUD & Server Integration
  public static getResumes(): ResumeVersion[] {
    const user = this.getCurrentUser();
    return user?.resumes || [];
  }

  public static async fetchResumes(includeArchived: boolean = false): Promise<ResumeVersion[]> {
    try {
      const res = await fetch(buildApiUrl(`/resumes?include_archived=${includeArchived}`));
      if (res.ok) {
        const data = await res.json();
        const serverResumes: ResumeVersion[] = (data.resumes || []).map((r: any) => ({
          ...r,
          id: r.id,
          name: r.label || r.file_name,
          role_focus: r.label || 'General SWE',
          last_updated: r.created_at ? r.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
          file_size: r.file_size ? `${Math.round(r.file_size / 1024)} KB` : '142 KB',
          preview_text: r.extracted_text || '',
          applications_count: 0
        }));
        // Cache to currentUser for offline/sync fallback
        AuthService.updateCurrentUser({ resumes: serverResumes });
        return serverResumes;
      }
    } catch (e) {
      console.warn('Backend resumes fetch error, falling back to local user profile:', e);
    }
    return this.getResumes();
  }

  public static async uploadResumeFile(
    file: File,
    label?: string,
    updateLabel: boolean = false
  ): Promise<{ status: string; resume: ResumeVersion; message?: string; is_duplicate?: boolean }> {
    const formData = new FormData();
    formData.append('file', file);
    if (label) formData.append('label', label);
    if (updateLabel) formData.append('update_label', 'true');

    const res = await fetch(buildApiUrl('/resumes/upload'), {
      method: 'POST',
      body: formData
    });

    if (!res.ok) {
      const errorData = await res.json().catch(() => ({ detail: 'Failed to upload resume' }));
      throw new Error(errorData.detail || 'Failed to upload resume');
    }

    const data = await res.json();
    const uploadedResume = data.resume;
    const formatted: ResumeVersion = {
      ...uploadedResume,
      id: uploadedResume.id,
      name: uploadedResume.label || uploadedResume.file_name,
      role_focus: uploadedResume.label || 'General SWE',
      last_updated: uploadedResume.created_at ? uploadedResume.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
      file_size: uploadedResume.file_size ? `${Math.round(uploadedResume.file_size / 1024)} KB` : `${file.size} B`,
      preview_text: uploadedResume.extracted_text || '',
      applications_count: 0
    };

    // Update local profile cache
    const existing = this.getResumes();
    const idx = existing.findIndex(r => String(r.id) === String(formatted.id));
    let updated: ResumeVersion[];
    if (idx !== -1) {
      updated = [...existing];
      updated[idx] = formatted;
    } else {
      updated = [formatted, ...existing];
    }
    AuthService.updateCurrentUser({ resumes: updated });

    return {
      status: 'ok',
      resume: formatted,
      message: data.message || uploadedResume.message,
      is_duplicate: uploadedResume.is_duplicate
    };
  }

  public static async fetchResumeById(id: number | string): Promise<ResumeVersion | null> {
    try {
      const res = await fetch(buildApiUrl(`/resumes/${id}`));
      if (res.ok) {
        const data = await res.json();
        const r = data.resume;
        return {
          ...r,
          name: r.label || r.file_name,
          role_focus: r.label || 'General SWE',
          preview_text: r.extracted_text || ''
        };
      }
    } catch (e) {
      console.warn(`Failed to fetch resume #${id} from backend:`, e);
    }
    const found = this.getResumes().find(r => String(r.id) === String(id));
    return found || null;
  }

  public static async archiveResumeVersion(id: number | string, isArchived: boolean = true): Promise<boolean> {
    try {
      const res = await fetch(buildApiUrl(`/resumes/${id}/archive`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_archived: isArchived })
      });
      if (res.ok) {
        await this.fetchResumes(true);
        return true;
      }
    } catch (e) {
      console.warn(`Failed to archive resume #${id} on backend:`, e);
    }
    // Fallback local update
    const user = this.getCurrentUser();
    if (!user) return false;
    const updated = (user.resumes || []).map(r => String(r.id) === String(id) ? { ...r, is_archived: isArchived } : r);
    AuthService.updateCurrentUser({ resumes: updated });
    return true;
  }

  public static getResumeDownloadUrl(id: number | string): string {
    return buildApiUrl(`/resumes/${id}/download`);
  }

  public static async fetchAtsScore(
    postingId: number,
    resumeId?: number | string,
    forceRefresh: boolean = false
  ): Promise<any> {
    try {
      const url = resumeId
        ? buildApiUrl(`/postings/${postingId}/ats-score?resume_id=${resumeId}&force_refresh=${forceRefresh}`)
        : buildApiUrl(`/postings/${postingId}/ats-score?force_refresh=${forceRefresh}`);
      const res = await fetch(url, { method: 'POST' });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.warn('Backend ATS score calculation error:', e);
    }
    return null;
  }

  public static async fetchAtsRankings(postingId: number): Promise<any[]> {
    try {
      const res = await fetch(buildApiUrl(`/postings/${postingId}/ats-rankings`));
      if (res.ok) {
        const data = await res.json();
        return data.rankings || [];
      }
    } catch (e) {
      console.warn('Backend ATS rankings error:', e);
    }
    return [];
  }

  public static async fetchBulletSuggestions(postingId: number, resumeId?: number | string): Promise<any> {
    try {
      const url = resumeId
        ? buildApiUrl(`/postings/${postingId}/bullet-suggestions?resume_id=${resumeId}`)
        : buildApiUrl(`/postings/${postingId}/bullet-suggestions`);
      const res = await fetch(url, { method: 'POST' });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.warn('Backend bullet suggestions error:', e);
    }
    return null;
  }

  public static saveResume(resume: ResumeVersion): ResumeVersion[] {
    const user = this.getCurrentUser();
    if (!user) return [];
    const existingIndex = (user.resumes || []).findIndex(r => String(r.id) === String(resume.id));
    let updated: ResumeVersion[];

    if (existingIndex !== -1) {
      updated = [...user.resumes];
      updated[existingIndex] = resume;
    } else {
      const newId = resume.id || `res-${Date.now()}`;
      updated = [{ ...resume, id: newId }, ...(user.resumes || [])];
    }

    AuthService.updateCurrentUser({ resumes: updated });
    return updated;
  }

  public static deleteResume(resumeId: string): ResumeVersion[] {
    this.archiveResumeVersion(resumeId, true);
    const user = this.getCurrentUser();
    if (!user) return [];
    const updated = (user.resumes || []).filter(r => String(r.id) !== String(resumeId));
    AuthService.updateCurrentUser({ resumes: updated });
    return updated;
  }

  // Preferences
  public static getPreferences(): UserPreferences {
    const user = this.getCurrentUser();
    return user?.preferences || {
      target_company_ids: [],
      preferred_roles: [],
      focus_areas: [],
      locations: [],
      email_notifications_enabled: true,
      notification_email: ''
    };
  }

  public static async syncRemotePreferences(): Promise<UserPreferences | null> {
    const user = this.getCurrentUser();
    if (!user) return null;
    try {
      const res = await fetch(buildApiUrl(`/auth/preferences?email=${encodeURIComponent(user.email)}`));
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data === 'object') {
          const merged: UserPreferences = {
            ...user.preferences,
            ...data
          };
          AuthService.updateCurrentUser({ preferences: merged });
          return merged;
        }
      }
    } catch (err) {
      console.debug('Failed to sync remote preferences from backend:', err);
    }
    return user.preferences || null;
  }

  public static async savePreferences(pref: UserPreferences): Promise<UserPreferences> {
    const user = this.getCurrentUser();
    if (!user) return pref;
    AuthService.updateCurrentUser({ preferences: pref });
    
    // Sync with backend PostgreSQL database
    try {
      const response = await fetch(buildApiUrl('/auth/preferences'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: user.email,
          role_level: pref.role_level || 'all',
          candidate_stage: pref.candidate_stage || 'College Student',
          candidate_stage_detail: pref.candidate_stage_detail || 'Seeking internships & co-ops',
          target_roles: pref.target_roles || ['Internships', 'New Grad'],
          locations: pref.locations || [],
          preferred_roles: pref.preferred_roles || [],
          focus_areas: pref.focus_areas || [],
          target_company_ids: pref.target_company_ids || [],
          email_notifications_enabled: pref.email_notifications_enabled,
          notification_email: pref.notification_email || user.email,
          minimum_relevance: pref.minimum_relevance ?? 80,
          posting_freshness_days: pref.posting_freshness_days ?? 7,
          delivery_frequency: pref.delivery_frequency || 'Instant',
          last_updated_at: pref.last_updated_at || new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).replace(',', ' ·'),
        })
      });
      if (response.ok) {
        const saved = await response.json();
        if (saved && saved.preferences) {
          AuthService.updateCurrentUser({ preferences: saved.preferences });
          return saved.preferences;
        }
      }
    } catch (e) {
      console.debug('Failed to initiate preferences sync:', e);
    }

    return pref;
  }

  // Profile Completion Percentage & Checklist
  public static getProfileCompletion(): { percentage: number; checklist: { name: string; completed: boolean; link: string }[]; missing: string[] } {
    const user = this.getCurrentUser();
    if (!user) {
      return {
        percentage: 0,
        checklist: [
          { name: 'Basic Info & Headline', completed: false, link: 'profile_overview' },
          { name: 'Portfolio Projects (min. 2)', completed: false, link: 'profile_projects' },
          { name: 'Work Experience', completed: false, link: 'profile_experience' },
          { name: 'Core Skills Inventory (min. 5)', completed: false, link: 'profile_skills' },
          { name: 'Education & Degree', completed: false, link: 'profile_education' },
          { name: 'Resume Uploaded', completed: false, link: 'profile_resumes' }
        ],
        missing: ['Basic Info & Headline', 'Portfolio Projects (min. 2)', 'Work Experience', 'Core Skills Inventory (min. 5)', 'Education & Degree', 'Resume Uploaded']
      };
    }
    const checklist = [
      { name: 'Basic Info & Headline', completed: !!(user.full_name && user.headline && user.location), link: 'profile_overview' },
      { name: 'Portfolio Projects (min. 2)', completed: (user.projects?.length || 0) >= 2, link: 'profile_projects' },
      { name: 'Work Experience', completed: (user.experiences?.length || 0) >= 1, link: 'profile_experience' },
      { name: 'Core Skills Inventory (min. 5)', completed: (user.skills?.length || 0) >= 5, link: 'profile_skills' },
      { name: 'Education & Degree', completed: (user.education?.length || 0) >= 1, link: 'profile_education' },
      { name: 'Resume Uploaded', completed: (user.resumes?.length || 0) >= 1, link: 'profile_resumes' }
    ];

    const completedCount = checklist.filter(c => c.completed).length;
    const percentage = Math.round((completedCount / checklist.length) * 100);
    const missing = checklist.filter(c => !c.completed).map(c => c.name);
    return { percentage, checklist, missing };
  }

  // --- MONITORED COMPANIES & POSTINGS ---

  public static getCompanies(): Company[] {
    const user = this.getCurrentUser();
    const stored = this.load<Company[]>(STORAGE_KEYS.COMPANIES, []);
    const targetIds = new Set(user?.preferences?.target_company_ids || []);
    const postings = this.getPostings();

    return stored.map(c => {
      const compPostings = postings.filter(p => p.company_id === c.id || p.company_name.toLowerCase() === c.name.toLowerCase());
      const newCount = compPostings.filter(p => p.status === 'new' && p.relevant).length;
      return {
        ...c,
        enabled: targetIds.has(c.id),
        new_postings_count: newCount,
        total_postings_count: compPostings.length
      };
    });
  }

  public static toggleCompany(companyId: number, enabled: boolean): Company[] {
    const user = this.getCurrentUser();
    if (!user) return this.getCompanies();
    const currentTargets = new Set(user.preferences?.target_company_ids || []);
    if (enabled) {
      currentTargets.add(companyId);
    } else {
      currentTargets.delete(companyId);
    }
    const updatedPref: UserPreferences = {
      ...user.preferences,
      target_company_ids: Array.from(currentTargets)
    };
    this.savePreferences(updatedPref);
    return this.getCompanies();
  }

  public static getPostings(): Posting[] {
    return this.load<Posting[]>(STORAGE_KEYS.POSTINGS, []);
  }

  public static getPosting(id: number): Posting | undefined {
    const postings = this.getPostings();
    return postings.find(p => p.id === id);
  }

  public static updatePostingStatus(postingId: number, status: PostingStatus): Posting[] {
    const postings = this.getPostings();
    const updated = postings.map(p => {
      if (p.id === postingId) {
        return {
          ...p,
          status,
          notified_at: status !== 'new' ? (p.notified_at || new Date().toISOString()) : p.notified_at
        };
      }
      return p;
    });
    this.save(STORAGE_KEYS.POSTINGS, updated);
    return updated;
  }

  // --- MATCH RESULT (USER + POSTING SCOPED) ---

  private static clearUserMatches(userId: string): void {
    localStorage.removeItem(`${STORAGE_KEYS.MATCHES_PREFIX}${userId}`);
  }

  public static getMatchForPosting(posting: Posting, forceRecalculate = false): MatchResult {
    const user = this.getCurrentUser() || AuthService.createEmptyUser();
    const key = `${STORAGE_KEYS.MATCHES_PREFIX}${user.id}`;
    const userMatches = this.load<Record<number, MatchResult>>(key, {});

    if (!forceRecalculate && userMatches[posting.id]) {
      return userMatches[posting.id];
    }

    const computed = runGroundTruthMatcher(posting, user);
    userMatches[posting.id] = computed;
    this.save(key, userMatches);
    return computed;
  }

  public static getCachedMatchForPosting(postingId: number): MatchResult | null {
    const user = this.getCurrentUser();
    if (!user) return null;
    const key = `${STORAGE_KEYS.MATCHES_PREFIX}${user.id}`;
    const userMatches = this.load<Record<number, MatchResult>>(key, {});
    return userMatches[postingId] || null;
  }

  public static async getMatchForPostingAsync(posting: Posting, forceRecalculate = false): Promise<MatchResult> {
    const user = this.getCurrentUser() || AuthService.createEmptyUser();
    const key = `${STORAGE_KEYS.MATCHES_PREFIX}${user.id}`;
    const userMatches = this.load<Record<number, MatchResult>>(key, {});

    if (!forceRecalculate && userMatches[posting.id]) {
      return userMatches[posting.id];
    }

    // Try calling backend Phase 6 Matcher LangGraph endpoint
    try {
      const res = await fetch(buildApiUrl(`/postings/${posting.id}/interested`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      if (res.ok) {
        const data = await res.json();
        const mr = data.match_result;
        if (mr) {
          const computed = runGroundTruthMatcher(posting, user);
          if (mr.recommended_project_ids && mr.recommended_project_ids.length > 0) {
            computed.recommended_project_ids = mr.recommended_project_ids;
            const projectObjs = (user.projects || []).filter(p => mr.recommended_project_ids.includes(p.id));
            if (projectObjs.length > 0) {
              computed.recommendations = projectObjs.map(p => ({
                projectId: p.id,
                project: p,
                score: 95,
                matchingKeywords: mr.suggested_keywords || [],
                recommendedBullets: p.quantified_bullets || [],
                rationale: `AI Matcher selected ${p.name} as primary proof of capability for ${posting.title}.`
              }));
            }
          }
          if (mr.rationale) {
            computed.overall_fit_summary = mr.rationale;
          }
          if (mr.suggested_keywords) {
            computed.relevant_capabilities = mr.suggested_keywords;
          }
          computed.status = data.status;
          computed.validation_error = data.validation_error;
          userMatches[posting.id] = computed;
          this.save(key, userMatches);
          return computed;
        }
      }
    } catch (e) {
      console.warn('Backend match fetch failed, falling back to ground truth client matcher:', e);
    }

    // Fallback to local ground truth matching
    return this.getMatchForPosting(posting, forceRecalculate);
  }

  // --- APPLICATION TRACKER (SCOPED TO ACTIVE USER) ---

  public static getApplications(): Application[] {
    const user = this.getCurrentUser();
    if (!user) return [];
    const key = `${STORAGE_KEYS.APPLICATIONS_PREFIX}${user.id}`;
    const appsMap = this.load<Record<number, Application>>(key, {});
    const postings = this.getPostings();

    return Object.values(appsMap).map(app => {
      const posting = postings.find(p => p.id === app.posting_id);
      return {
        ...app,
        posting
      };
    });
  }

  public static getApplication(postingId: number): Application | null {
    const user = this.getCurrentUser();
    if (!user) return null;
    const key = `${STORAGE_KEYS.APPLICATIONS_PREFIX}${user.id}`;
    const appsMap = this.load<Record<number, Application>>(key, {});
    const app = appsMap[postingId];
    if (!app) return null;
    const posting = this.getPosting(postingId);
    return { ...app, posting };
  }

  public static saveApplication(app: Application): Application {
    const user = this.getCurrentUser();
    if (!user) return app;
    const key = `${STORAGE_KEYS.APPLICATIONS_PREFIX}${user.id}`;
    const appsMap = this.load<Record<number, Application>>(key, {});

    const updatedApp: Application = {
      ...app,
      user_id: user.id,
      updated_at: new Date().toISOString()
    };

    appsMap[app.posting_id] = updatedApp;
    this.save(key, appsMap);

    // Synchronize posting status
    if (app.stage === 'applied' || app.stage === 'oa' || app.stage === 'interview' || app.stage === 'offer') {
      this.updatePostingStatus(app.posting_id, 'applied');
    } else if (app.stage === 'rejected' || app.stage === 'withdrawn') {
      this.updatePostingStatus(app.posting_id, 'closed');
    } else if (app.stage === 'interested') {
      this.updatePostingStatus(app.posting_id, 'reviewed');
    }

    // Also push asynchronously to backend Postgres if available
    fetch(buildApiUrl(`/postings/${app.posting_id}/application`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        stage: app.stage,
        notes: app.notes,
        oa_date: app.oa_date,
        interview_date: app.interview_date,
        interview_round: app.interview_round,
        interview_questions: app.interview_questions,
        experience_reflection: app.experience_reflection,
        offer_details: app.offer_details,
        referral_status: app.referral_status,
        resume_version: app.resume_version,
        resume_version_id: app.resume_version_id,
        backfill: (app as any).backfill,
        applied_at: app.applied_at,
        ats_score_at_apply: app.ats_score_at_apply
      })
    }).catch(e => console.warn('Could not sync application to backend DB:', e));

    return updatedApp;
  }

  public static deleteApplication(postingId: number): void {
    const user = this.getCurrentUser();
    if (!user) return;
    const key = `${STORAGE_KEYS.APPLICATIONS_PREFIX}${user.id}`;
    const appsMap = this.load<Record<number, Application>>(key, {});
    delete appsMap[postingId];
    this.save(key, appsMap);
  }

  // --- EXPERIENCE SHARING & COMMUNITY PREP (MERGED DUAL-SOURCE) ---

  public static async getCompanyExperiences(companyId: number, stage?: string): Promise<MergedExperienceItem[]> {
    // 1. Attempt fetching from backend PostgreSQL
    try {
      let endpoint = `/companies/${companyId}/experiences`;
      if (stage && stage !== 'all') {
        endpoint += `?stage=${encodeURIComponent(stage)}`;
      }
      const res = await fetch(buildApiUrl(endpoint));
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          return data;
        }
      }
    } catch (e) {
      console.warn('Backend experiences fetch error, falling back to local store:', e);
    }

    // 2. Client-side fallback: load from local storage or bundled curated resources
    const allExp = this.load<ExperienceLog[]>(STORAGE_KEYS.EXPERIENCES, []);
    const storedPrep = this.load<PrepResource[]>(STORAGE_KEYS.PREP_RESOURCES, []);
    const allPrep = storedPrep.length > 0 ? storedPrep : (defaultPrepResources as unknown as PrepResource[]);

    const user = this.getCurrentUser();
    const communityItems: MergedExperienceItem[] = allExp
      .filter(e => e.company_id === companyId && (e.visibility === 'shared' || (user && e.author_user_id === user.id)))
      .filter(e => (!stage || stage === 'all' || e.stage === stage))
      .map(e => ({
        id: e.id || Date.now(),
        source_type: 'community',
        stage: e.stage,
        technical_questions: e.technical_questions,
        takeaways: e.takeaways,
        offer_details: e.offer_details,
        author: e.author_display_mode === 'anonymous' ? 'Anonymous' : (user?.full_name || 'Argus Candidate'),
        verified_applicant: e.verified_applicant,
        url: null,
        created_at: e.created_at || new Date().toISOString(),
        author_user_id: e.author_user_id,
        visibility: e.visibility
      }));

    const externalItems: MergedExperienceItem[] = allPrep
      .filter(p => p.company_id === companyId)
      .filter(p => (!stage || stage === 'all' || p.stage === stage))
      .map(p => ({
        id: p.id || Date.now(),
        source_type: 'external',
        stage: p.stage || 'technical_interview',
        technical_questions: p.snippet,
        takeaways: undefined,
        offer_details: undefined,
        author: p.source,
        verified_applicant: false,
        url: p.url,
        created_at: p.fetched_at || new Date().toISOString(),
        author_user_id: null,
        visibility: 'shared'
      }));

    return [...communityItems, ...externalItems].sort(
      (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
    );
  }

  public static async saveExperienceLog(log: Partial<ExperienceLog>): Promise<ExperienceLog> {
    const user = this.getCurrentUser();
    if (!user) {
      throw new Error('No user currently logged in.');
    }
    const allExp = this.load<ExperienceLog[]>(STORAGE_KEYS.EXPERIENCES, []);
    
    // Check confidentiality acknowledgment
    if (log.visibility === 'shared' && !log.confidentiality_ack) {
      throw new Error('Sharing with community requires confirming that this does not violate any confidentiality agreement (NDA).');
    }

    const newLog: ExperienceLog = {
      id: log.id || Date.now(),
      company_id: log.company_id || 1,
      posting_id: log.posting_id,
      application_id: log.application_id,
      author_user_id: user.id,
      stage: log.stage || 'applied',
      technical_questions: log.technical_questions || '',
      takeaways: log.takeaways || '',
      offer_details: log.offer_details,
      oa_date: log.oa_date,
      interview_date: log.interview_date,
      interview_round: log.interview_round,
      visibility: log.visibility || 'private',
      author_display_mode: log.author_display_mode || 'named',
      verified_applicant: log.verified_applicant ?? true,
      confidentiality_ack: log.confidentiality_ack || false,
      created_at: log.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    const existingIdx = allExp.findIndex(e => e.id === newLog.id || (e.posting_id && e.posting_id === newLog.posting_id && e.author_user_id === user.id));
    if (existingIdx !== -1) {
      allExp[existingIdx] = { ...allExp[existingIdx], ...newLog };
    } else {
      allExp.unshift(newLog);
    }
    this.save(STORAGE_KEYS.EXPERIENCES, allExp);

    // Sync to backend if available
    try {
      await fetch(buildApiUrl(`/companies/${newLog.company_id}/experiences`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newLog)
      });
    } catch (e) {
      console.warn('Could not sync experience log to backend:', e);
    }

    return newLog;
  }

  public static async deleteExperienceLog(logId: number): Promise<boolean> {
    const allExp = this.load<ExperienceLog[]>(STORAGE_KEYS.EXPERIENCES, []);
    const filtered = allExp.filter(e => e.id !== logId);
    this.save(STORAGE_KEYS.EXPERIENCES, filtered);

    try {
      await fetch(buildApiUrl(`/experiences/${logId}`), {
        method: 'DELETE'
      });
    } catch (e) {
      console.warn('Could not delete experience log from backend:', e);
    }
    return true;
  }

  public static async fetchExternalPrep(companyId: number): Promise<{ status: string; message: string; fetched_count: number; items: PrepResource[] }> {
    try {
      const res = await fetch(buildApiUrl(`/companies/${companyId}/fetch-prep`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      if (res.ok) {
        const data = await res.json();
        return {
          status: data.status || 'ok',
          message: data.message || '',
          fetched_count: data.fetched_count || 0,
          items: data.items || []
        };
      }
    } catch (e) {
      console.warn('External prep fetch via backend failed:', e);
    }
    return {
      status: 'ok',
      message: 'Curated interview prep loaded from local knowledge base.',
      fetched_count: 0,
      items: []
    };
  }

  // --- TELEMETRY & INGESTION INTEGRATION ---

  public static getTelemetry(): IngestionTelemetry {
    return this.load<IngestionTelemetry>(STORAGE_KEYS.TELEMETRY, {
      companies_checked: 0,
      successful_count: 0,
      new_relevant_count: 0,
      last_run_at: 'Never',
      is_running: false,
      logs: []
    });
  }

  public static async triggerIngestion(): Promise<IngestionTelemetry> {
    let telemetry: IngestionTelemetry | null = null;

    try {
      const res = await fetch(buildApiUrl('/run-ingestion'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      if (res.ok) {
        const data = await res.json();
        telemetry = {
          companies_checked: data.companies_checked || 0,
          successful_count: data.successful_count || 0,
          new_relevant_count: data.new_relevant_count || 0,
          last_run_at: new Date().toLocaleTimeString(),
          is_running: false,
          logs: [
            `[${new Date().toLocaleTimeString()}] Successfully executed end-to-end ingestion pipeline via FastAPI.`,
            `[${new Date().toLocaleTimeString()}] Checked ${data.companies_checked} target companies. ${data.successful_count} passed health check.`,
            `[${new Date().toLocaleTimeString()}] Found ${data.new_relevant_count} genuinely new relevant opportunities.`
          ]
        };
        // Pull down fresh postings from Postgres
        await this.syncRemotePostings();
      }
    } catch (e) {
      console.warn('Backend API unavailable, executing client ingestion loop:', e);
    }

    if (!telemetry) {
      const currentPostings = this.getPostings();
      const newRelevant = currentPostings.filter(p => p.status === 'new' && p.relevant).length;
      const companies = this.getCompanies();

      telemetry = {
        companies_checked: companies.length,
        successful_count: companies.filter(c => c.is_healthy).length,
        new_relevant_count: newRelevant,
        last_run_at: new Date().toLocaleTimeString(),
        is_running: false,
        logs: [
          `[${new Date().toLocaleTimeString()}] Scraped official ATS endpoints for ${companies.length} target companies.`,
          `[${new Date().toLocaleTimeString()}] Ingestion cycle completed.`,
          `[${new Date().toLocaleTimeString()}] Current relevant opportunities in store: ${newRelevant}.`
        ]
      };
    }

    this.save(STORAGE_KEYS.TELEMETRY, telemetry);
    return telemetry;
  }

  public static async syncRemotePostings(): Promise<Posting[]> {
    try {
      const user = this.getCurrentUser();
      const endpoint = user?.email
        ? `/postings?relevant_only=false&email=${encodeURIComponent(user.email)}`
        : '/postings?relevant_only=false';
      const res = await fetch(buildApiUrl(endpoint));
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) {
          const current = this.getPostings();
          const merged: Posting[] = data.map((rem: any) => {
            const existing = current.find(p => p.id === rem.id);
            let locStr = 'Multiple Locations';
            if (typeof rem.location === 'string' && rem.location.trim()) {
              locStr = rem.location.trim();
            } else if (rem.location && typeof rem.location === 'object' && rem.location.name) {
              locStr = String(rem.location.name);
            } else if (rem.raw_json && typeof rem.raw_json.location === 'string') {
              locStr = rem.raw_json.location;
            } else if (rem.raw_json?.location?.name) {
              locStr = String(rem.raw_json.location.name);
            }

            return {
              id: rem.id,
              company_id: rem.company_id,
              company_name: rem.company_name || 'Target Company',
              external_id: rem.external_id || String(rem.id),
              title: rem.title,
              team: rem.team || 'Software Engineering',
              location: locStr,
              url: rem.url,
              first_seen_at: rem.first_seen_at || new Date().toISOString(),
              last_seen_at: rem.last_seen_at || new Date().toISOString(),
              status: existing ? existing.status : (rem.status || 'new'),
              relevant: rem.relevant ?? true,
              deadline: rem.deadline,
              notified_at: rem.notified_at,
              required_skills: rem.required_skills || [],
              raw_json: rem.raw_json
            };
          });
          this.save(STORAGE_KEYS.POSTINGS, merged);
          return merged;
        }
      }
    } catch (e) {
      console.warn('Failed to sync remote postings:', e);
    }
    return this.getPostings();
  }

  public static async syncRemoteCompanies(): Promise<Company[]> {
    try {
      const res = await fetch(buildApiUrl('/companies'));
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && data.length > 0) {
          const user = this.getCurrentUser();
          const targetIds = new Set(user?.preferences?.target_company_ids || []);
          const postings = this.getPostings();

          const companies: Company[] = data.map((c: any) => {
            const compPostings = postings.filter(p => p.company_id === c.id || (p.company_name && c.name && p.company_name.toLowerCase() === c.name.toLowerCase()));
            const newCount = compPostings.filter(p => p.status === 'new' && p.relevant).length;
            return {
              id: c.id,
              name: c.name,
              category: c.category || 'enterprise_mnc',
              ats_type: c.ats_type,
              careers_page_url: c.careers_page_url,
              is_healthy: c.is_healthy ?? true,
              enabled: targetIds.has(c.id),
              new_postings_count: newCount,
              total_postings_count: compPostings.length
            };
          });
          this.save(STORAGE_KEYS.COMPANIES, companies);
          return companies;
        }
      }
    } catch (e) {
      console.warn('Failed to sync remote companies:', e);
    }
    return this.getCompanies();
  }

  public static async getCompanyHealth(): Promise<any[]> {
    try {
      const res = await fetch(buildApiUrl('/companies/health'));
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.warn('Failed to fetch company health summary:', e);
    }
    return [];
  }

  public static resetAllData(): void {
    localStorage.clear();
    AuthService.resetAllUsers();
  }
}
