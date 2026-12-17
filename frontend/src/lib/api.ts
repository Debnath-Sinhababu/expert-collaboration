import { supabase } from './supabase'
import { SUPERADMIN_ACTING_INSTITUTION_KEY, SUPERADMIN_ACTING_EXPERT_KEY } from './superAdminActing'

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000'

/** Avoid URLSearchParams stringifying undefined as "undefined" (breaks backend ilike filters). */
function serializeQueryParts(record: Record<string, string | number | boolean | undefined | null>): string {
  const u = new URLSearchParams()
  for (const [k, v] of Object.entries(record)) {
    if (v === undefined || v === null) continue
    u.set(k, String(v))
  }
  return u.toString()
}


function localDateStr(date: Date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const getAuthHeaders = async () => {
  const { data: { session } } = await supabase.auth.getSession()
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  
  if (session?.access_token) {
    headers['Authorization'] = `Bearer ${session.access_token}`
  }

  const role = session?.user?.user_metadata?.role as string | undefined
  if (role === 'super_admin' && typeof window !== 'undefined') {
    const actingExpert = sessionStorage.getItem(SUPERADMIN_ACTING_EXPERT_KEY)
    const actingInstitution = sessionStorage.getItem(SUPERADMIN_ACTING_INSTITUTION_KEY)
    if (actingExpert) {
      headers['X-Acting-Expert-Id'] = actingExpert
    } else if (actingInstitution) {
      headers['X-Acting-Institution-Id'] = actingInstitution
    }
  }
  
  return headers
}

/** Authorization + acting headers only (no Content-Type). Use for multipart FormData requests. */
export async function getAuthHeadersForFormData() {
  const headers = await getAuthHeaders()
  const out: Record<string, string> = {
    Authorization: headers.Authorization || ''
  }
  if (headers['X-Acting-Expert-Id']) out['X-Acting-Expert-Id'] = headers['X-Acting-Expert-Id']
  if (headers['X-Acting-Institution-Id']) out['X-Acting-Institution-Id'] = headers['X-Acting-Institution-Id']
  return out
}

export const api = {
  auth: {
    register: async (payload: { email: string; password: string; role: 'student' | 'expert' | 'institution' }) => {
      const res = await fetch(`${API_BASE_URL}/api/auth/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to create account')
      return json as { success: boolean; needsEmailVerification: boolean; user: { id: string; email: string; role: string } }
    },
    confirmEmail: async (token: string) => {
      const res = await fetch(`${API_BASE_URL}/api/auth/confirm-email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ token }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to confirm email')
      return json as { success: boolean; user: { userId: string; email: string | null; confirmed: boolean } }
    },
    forgotPassword: async (email: string) => {
      return fetch(`${API_BASE_URL}/api/auth/forgot-password`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email })
      }).then(async (res) => {
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(json?.error || 'Failed to send reset email')
        return json
      })
    },
    confirmPasswordReset: async (payload: { token: string; password: string }) => {
      const res = await fetch(`${API_BASE_URL}/api/auth/password-reset/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to update password')
      return json as { success: boolean; userId: string }
    },
    completeExistingProfile: async (role: 'student' | 'expert' | 'institution') => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/auth/complete-existing-profile`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ role }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to check existing profile')
      return json as {
        success: boolean
        linked: boolean
        role?: 'student' | 'expert' | 'institution'
        profileId?: string
        redirectTo?: string
      }
    }
  },
  internshipApplications: {
    create: async (data: any) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/internship-applications`, { method: 'POST', headers, body: JSON.stringify(data) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to apply')
      return json
    },
    status: async (internshipId: string) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ internship_id: internshipId, _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/internship-applications/status?${query}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to fetch application status')
      return json as { applied: boolean; status: string | null }
    },
    list: async (params?: { page?: number; limit?: number; stage?: string }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ ...(params as any), _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/internship-applications${query ? `?${query}` : ''}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to fetch applications')
      return json
    }
  },
  experts: {
    getAll: async (params?: { 
      page?: number; 
      limit?: number; 
      search?: string; 
      subskill_search?: string;
      domain_expertise?: string;
      expert_type?: string;
      expert_service?: string;
      min_hourly_rate?: number;
      max_hourly_rate?: number;
      state?: string;
      is_verified?: boolean;
      interested?: boolean;
      min_rating?: number;
      sort_by?: string;
      sort_order?: 'asc' | 'desc';
    }) => {
      const headers = await getAuthHeaders()
      const query = serializeQueryParts({ ...(params || {}), _t: Date.now() })
      return fetch(`${API_BASE_URL}/api/experts${query ? `?${query}` : ''}`, { headers }).then(res => res.json())
    },
    getById: async (id: string) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/experts/${id}`, { headers }).then(res => res.json())
    },
    getByUserId: async (userId: string) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/experts/user/${userId}?${query}`, { headers })
      if (res.status === 404) {
        return null
      }
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(json?.error || `Failed to fetch expert for user ${userId}`)
      }
      return json
    },
    getInvoices: async (expertId: string) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/experts/${expertId}/invoices?_t=${Date.now()}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to load invoices')
      return json
    },
    getRecommended: async (projectId: string) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/experts/recommended/${projectId}`, { headers }).then(res => res.json())
    },
    create: async (data: any) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/experts`, {
        method: 'POST',
        headers,
        body: JSON.stringify(data)
      }).then(res => res.json())
    },
    update: async (id: string, data: any) => {
      const headers = await getAuthHeaders()
      const response = await fetch(`${API_BASE_URL}/api/experts/${id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(data)
      })
      
      if (!response.ok) {
        const errorText = await response.text()
        throw new Error(`HTTP error! status: ${response.status}, message: ${errorText}`)
      }
      
      const responseText = await response.text()
      if (!responseText) {
        return { success: true }
      }
      
      try {
        return JSON.parse(responseText)
      } catch (parseError) {
        return { success: true }
      }
    }
    ,
    setCalxbookVisibility: async (id: string, visible: boolean) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/experts/${id}/calxbook-visibility`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ calxbook_verified: visible })
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to update calxbook visibility')
      return json
    },
    joinCalxbook: async (id: string) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/experts/${id}/join-calxbook`, {
        method: 'POST',
        headers,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to join Calxbook')
      return json as { redirect_url: string }
    },
    switchCalxbook: async (id: string) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/experts/${id}/switch-calxbook`, {
        method: 'POST',
        headers,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to switch to Calxbook')
      return json as { redirect_url: string }
    },
    getAvailability: async (
      id: string,
      range: { from: string; to: string; project_id?: string }
    ) => {
      const headers = await getAuthHeaders()
      const params: Record<string, string> = { from: range.from, to: range.to }
      if (range.project_id) params.project_id = range.project_id
      const query = new URLSearchParams(params).toString()
      const res = await fetch(`${API_BASE_URL}/api/experts/${id}/availability?${query}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to load availability')
      return json
    },
    addAvailability: async (id: string, slot: { start_at: string; end_at: string }) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/experts/${id}/availability`, {
        method: 'POST',
        headers,
        body: JSON.stringify(slot),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to add availability')
      return json
    },
    addAvailabilityBulk: async (
      id: string,
      body: {
        days_of_week: number[]
        start_time: string
        end_time: string
        from_date: string
        to_date: string
      }
    ) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/experts/${id}/availability/bulk`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to add bulk availability')
      return json
    },
    deleteAvailability: async (id: string, slotId: string) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/experts/${id}/availability/${slotId}`, {
        method: 'DELETE',
        headers,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to delete availability')
      return json
    },
  },

  internships: {
    create: async (data: any) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/internships`, {
        method: 'POST',
        headers,
        body: JSON.stringify(data)
      }).then(async (res) => {
        const json = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(json?.error || 'Failed to create internship')
        return json
      })
    },
    getAll: async (params?: { page?: number; limit?: number }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ ...(params as any), _t: Date.now().toString() }).toString()
      return fetch(`${API_BASE_URL}/api/internships${query ? `?${query}` : ''}`, { headers }).then(res => res.json())
    },
    getVisible: async (params?: { page?: number; limit?: number; search?: string; work_mode?: string; engagement?: string; paid?: boolean | string; min_stipend?: number | string; max_stipend?: number | string; skills?: string; location?: string }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ ...(params as any), _t: Date.now().toString() }).toString()
      return fetch(`${API_BASE_URL}/api/internships/visible${query ? `?${query}` : ''}`, { headers }).then(res => res.json())
    },
    getById: async (id: string) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ _t: Date.now().toString() }).toString()
      return fetch(`${API_BASE_URL}/api/internships/${id}?${query}`, { headers }).then(res => res.json())
    },
    getApplications: async (id: string, params?: { page?: number; limit?: number; stage?: 'pending' | 'interview' | 'selected' | 'rejected' }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ ...(params as any), _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/internships/${id}/applications${query ? `?${query}` : ''}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to fetch applications')
      return json
    },
    updateApplicationStatus: async (applicationId: string, status: string, extras?: { interview_scheduled_at?: string }) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/internship-applications/${applicationId}/status`, { method: 'PUT', headers, body: JSON.stringify({ status, ...(extras || {}) }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to update status')
      return json
    }
  },
  internshipApplicationsInstitution: {
    list: async (id: string, params?: { page?: number; limit?: number; stage?: 'pending' | 'approved' | 'rejected' }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ ...(params as any), _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/internships/${id}/applications/institution${query ? `?${query}` : ''}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to fetch applications')
      return json
    },
    updateStatus: async (applicationId: string, status: 'approved_institution' | 'rejected_institution') => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/internship-applications/${applicationId}/institution-status`, { method: 'PUT', headers, body: JSON.stringify({ status }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to update status')
      return json
    }
  },

  // Freelancing
  freelance: {
    createProject: async (formData: FormData) => {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch(`${API_BASE_URL}/api/freelance/projects`, { method: 'POST', headers: { Authorization: `Bearer ${session?.access_token || ''}` }, body: formData })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to create project')
      return json
    },
    getCorporateProjects: async (params?: { page?: number; limit?: number }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ ...(params as any), _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/freelance/projects${query ? `?${query}` : ''}`, { headers })
      const json = await res.json().catch(() => ([]))
      if (!res.ok) throw new Error(json?.error || 'Failed to fetch projects')
      return json
    },
    getVisibleProjects: async () => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/freelance/projects/visible`, { headers })
      const json = await res.json().catch(() => ([]))
      if (!res.ok) throw new Error(json?.error || 'Failed to fetch projects')
      return json
    },
    getProjectById: async (id: string) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/freelance/projects/${id}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to fetch project')
      return json
    },
    apply: async (project_id: string, cover_letter?: string) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/freelance/applications`, { method: 'POST', headers, body: JSON.stringify({ project_id, cover_letter }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to apply')
      return json
    },
    applicationStatus: async (project_id: string) => {
      const headers = await getAuthHeaders()
      const q = new URLSearchParams({ project_id, _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/freelance/applications/status?${q}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed')
      return json as { applied: boolean; status: string | null; application_id?: string | null }
    },
    listMyApplications: async (params?: { page?: number; limit?: number; status?: 'pending' | 'shortlisted' | 'rejected' }) => {
      const headers = await getAuthHeaders()
      const q = new URLSearchParams({ ...(params as any), _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/freelance/my-applications${q ? `?${q}` : ''}`, { headers })
      const json = await res.json().catch(() => ([]))
      if (!res.ok) throw new Error(json?.error || 'Failed to fetch applications')
      return json
    },
    listMySubmissions: async (params?: { page?: number; limit?: number }) => {
      const headers = await getAuthHeaders()
      const q = new URLSearchParams({ ...(params as any), _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/freelance/my-submissions${q ? `?${q}` : ''}`, { headers })
      const json = await res.json().catch(() => ([]))
      if (!res.ok) throw new Error(json?.error || 'Failed to fetch submissions')
      return json
    },
    listApplications: async (id: string, params?: { page?: number; limit?: number; status?: 'pending' | 'shortlisted' | 'rejected' }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ ...(params as any), _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/freelance/projects/${id}/applications${query ? `?${query}` : ''}`, { headers })
      const json = await res.json().catch(() => ([]))
      if (!res.ok) throw new Error(json?.error || 'Failed to fetch applications')
      return json
    },
    updateApplicationStatus: async (appId: string, status: 'shortlisted' | 'rejected') => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/freelance/applications/${appId}/status`, { method: 'PUT', headers, body: JSON.stringify({ status }) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to update status')
      return json
    },
    submitWork: async (project_id: string, application_id: string, formData: FormData) => {
      const { data: { session } } = await supabase.auth.getSession()
      formData.append('project_id', project_id)
      formData.append('application_id', application_id)
      const res = await fetch(`${API_BASE_URL}/api/freelance/submissions`, { method: 'POST', headers: { Authorization: `Bearer ${session?.access_token || ''}` }, body: formData })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to submit')
      return json
    },
    listSubmissions: async (id: string, params?: { page?: number; limit?: number }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ ...(params as any), _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/freelance/projects/${id}/submissions${query ? `?${query}` : ''}`, { headers })
      const json = await res.json().catch(() => ([]))
      if (!res.ok) throw new Error(json?.error || 'Failed to fetch submissions')
      return json
    }
  },

  institutions: {
    getAll: async (params?: { page?: number; limit?: number; search?: string; type?: string; exclude_type?: string }) => {
      const headers = await getAuthHeaders()
      const query = serializeQueryParts({ ...(params || {}), _t: Date.now() })
      return fetch(`${API_BASE_URL}/api/institutions${query ? `?${query}` : ''}`, { headers }).then(res => res.json())
    },
    getById: async (id: string) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ _t: Date.now().toString() }).toString()
      return fetch(`${API_BASE_URL}/api/institutions/${id}?${query}`, { headers }).then(res => res.json())
    },
    getByUserId: async (userId: string) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/institutions/user/${userId}?${query}`, { headers })
      // Normalize 404 to null so callers can do a simple truthy check
      if (res.status === 404) {
        return null
      }
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(json?.error || `Failed to fetch institution for user ${userId}`)
      }
      return json
    },
    create: async (data: any, formData?: FormData) => {
      const headers = await getAuthHeaders()
      const isFormData = formData && formData instanceof FormData
      const fetchOpts: RequestInit = {
        method: 'POST',
        headers: isFormData
          ? {
              Authorization: headers.Authorization || '',
              ...(headers['X-Acting-Institution-Id']
                ? { 'X-Acting-Institution-Id': headers['X-Acting-Institution-Id'] }
                : {})
            }
          : headers,
        body: isFormData ? formData : JSON.stringify(data)
      }
      return fetch(`${API_BASE_URL}/api/institutions`, fetchOpts).then(res => res.json())
    },
    update: async (id: string, data: any, formData?: FormData) => {
      const headers = await getAuthHeaders()
      const isFormData = formData && formData instanceof FormData
      const fetchOpts: RequestInit = {
        method: 'PUT',
        headers: isFormData
          ? {
              Authorization: headers.Authorization || '',
              ...(headers['X-Acting-Institution-Id']
                ? { 'X-Acting-Institution-Id': headers['X-Acting-Institution-Id'] }
                : {})
            }
          : headers,
        body: isFormData ? formData : JSON.stringify(data)
      }
      return fetch(`${API_BASE_URL}/api/institutions/${id}`, fetchOpts).then(res => res.json())
    }
  },


  projects: {
    getAll: async (params?: { 
      page?: number; 
      limit?: number; 
      search?: string; 
      type?: string; 
      min_hourly_rate?: number; 
      max_hourly_rate?: number;
      status?: string;
      has_active_bookings?: boolean;
      institution_id?: string;
      expert_id?: string; // Add expert_id to filter out projects they've already applied to
      domain_expertise?: string; // For similar projects
      required_expertise?: string; // For similar projects (comma-separated)
    }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({
        ...params as any,
        _t: Date.now().toString()
      }).toString()
      return fetch(`${API_BASE_URL}/api/projects${query ? `?${query}` : ''}`, { headers }).then(res => res.json())
    },
    getRecommended: async (expertId: string) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/projects/recommended/${expertId}`, { headers }).then(res => res.json())
    },
    getTypes: async () => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/projects/types?${query}`, { headers })
      const json = await res.json().catch(() => ([]))
      if (!res.ok) throw new Error(json?.error || 'Failed to load project types')
      return Array.isArray(json) ? json : []
    },
    getCounts: async (params?: { institution_id: string }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({
        ...(params || {}),
        _t: Date.now().toString(),
      } as any).toString()
      const res = await fetch(`${API_BASE_URL}/api/projects/counts?${query}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to load project counts')
      return json
    },
    getById: async (id: string) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ _t: Date.now().toString() }).toString()
      return fetch(`${API_BASE_URL}/api/projects/${id}?${query}`, { headers }).then(res => res.json())
    },
    create: async (formData: FormData) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/projects`, {
        method: 'POST',
        headers: {
          Authorization: headers.Authorization || '',
          ...(headers['X-Acting-Institution-Id']
            ? { 'X-Acting-Institution-Id': headers['X-Acting-Institution-Id'] }
            : {})
        },
        body: formData
      })

      const text = await res.text().catch(() => '')
      let json: any = {}
      try {
        json = text ? JSON.parse(text) : {}
      } catch {
        json = {}
      }
      if (!res.ok) throw new Error(json?.error || text || 'Failed to create project')
      return json
    },
    update: async (id: string, data: any) => {
      const headers = await getAuthHeaders()
      const isFormData = typeof FormData !== 'undefined' && data instanceof FormData
      const response = await fetch(`${API_BASE_URL}/api/projects/${id}`, {
        method: 'PUT',
        headers: isFormData
          ? {
              Authorization: headers.Authorization || '',
              ...(headers['X-Acting-Institution-Id']
                ? { 'X-Acting-Institution-Id': headers['X-Acting-Institution-Id'] }
                : {})
            }
          : headers,
        body: isFormData ? data : JSON.stringify(data)
      })

      const text = await response.text().catch(() => '')
      let json: any = {}
      try {
        json = text ? JSON.parse(text) : {}
      } catch {
        json = {}
      }
      if (!response.ok) {
        throw new Error(json?.error || text || `HTTP error! status: ${response.status}`)
      }
      if (response.status === 202) {
        return { pendingApproval: true, ...json }
      }
      return Object.keys(json).length ? json : { success: true }
    },
    getEditRequest: async (id: string) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/projects/${id}/edit-request?${query}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to load edit request')
      return json
    }
  },

  applications: {
    getAll: async (params?: { expert_id?: string; project_id?: string; institution_id?: string; page?: number; limit?: number; status?: string }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({
        ...params as any,
        _t: Date.now().toString()
      }).toString()
      return fetch(`${API_BASE_URL}/api/applications${query ? `?${query}` : ''}`, { headers }).then(res => res.json())
    },
    getCounts: async (params?: { expert_id?: string; project_id?: string; institution_id?: string; status?: string }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({
        ...params as any,
        _t: Date.now().toString()
      }).toString()
      return fetch(`${API_BASE_URL}/api/applications/counts${query ? `?${query}` : ''}`, { headers }).then(res => res.json())
    },
    create: async (data: any) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/applications`, {
        method: 'POST',
        headers,
        body: JSON.stringify(data)
      }).then(res => res.json())
    },
    update: async (id: string, data: any) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/applications/${id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(data)
      }).then(res => res.json())
    },
    updateRate: async (id: string, data: any) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/applications/${id}/rate`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(data)
      }).then(res => res.json())
    },
    confirmLock: async (id: string, data: any = {}) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/applications/${id}/confirm-lock`, {
        method: 'POST',
        headers,
        body: JSON.stringify(data)
      }).then(res => res.json())
    },
    previewOfferLetter: async (id: string, data: { payment_term: string }) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/applications/${id}/offer-letter-preview`, {
        method: 'POST',
        headers,
        body: JSON.stringify(data)
      }).then(async (res) => {
        const body = await res.json()
        if (!res.ok) throw new Error(body?.error || 'Failed to load offer letter preview')
        return body
      })
    },
    checkStatus: async (projectId: string, expertIds: string[]) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/applications/check-status`, {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ projectId, expertIds })
      }).then(res => res.json())
    }
  },

  onboarding: {
    getAll: async (params?: { expert_id?: string; institution_id?: string; application_id?: string; status?: string }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ ...params as any, _t: Date.now().toString() }).toString()
      return fetch(`${API_BASE_URL}/api/onboarding${query ? `?${query}` : ''}`, { headers }).then(res => res.json())
    },
    getById: async (id: string) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/onboarding/${id}`, { headers }).then(res => res.json())
    },
    previewHtml: async (id: string) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/onboarding/${id}/preview-html`, { headers }).then(res => res.json())
    },
    accept: async (id: string, signature?: { signature_name: string; signature_date: string }) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/onboarding/${id}/accept`, {
        method: 'POST',
        headers,
        body: JSON.stringify(signature || {})
      }).then(res => res.json())
    },
    decline: async (id: string, reason: string) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/onboarding/${id}/decline`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ reason })
      }).then(res => res.json())
    }
  },

  bookings: {
    getAll: async (params?: { expert_id?: string; institution_id?: string; project_id?: string; page?: number; limit?: number }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams(params as any).toString()
      return fetch(`${API_BASE_URL}/api/bookings${query ? `?${query}` : ''}`, { headers }).then(res => res.json())
    },
    getCounts: async (params?: { expert_id?: string; institution_id?: string; project_id?: string }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams(params as any).toString()
      return fetch(`${API_BASE_URL}/api/bookings/counts${query ? `?${query}` : ''}`, { headers }).then(res => res.json())
    },
    create: async (data: any) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/bookings`, {
        method: 'POST',
        headers,
        body: JSON.stringify(data)
      }).then(res => res.json())
    },
    update: async (id: string, data: any) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/bookings/${id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(data)
      }).then(res => res.json())
    },
    requestCompletion: async (id: string, data?: { note?: string | null; acknowledge_low_attendance?: boolean }) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/bookings/${id}/request-completion`, {
        method: 'POST',
        headers,
        body: JSON.stringify(data || {})
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const err: any = new Error(json?.error || 'Failed to request completion')
        err.status = res.status
        err.payload = json
        throw err
      }
      return json
    },
    approveCompletion: async (id: string, data?: { note?: string | null }) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/bookings/${id}/approve-completion`, {
        method: 'POST',
        headers,
        body: JSON.stringify(data || {})
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to approve completion')
      return json
    },
    declineCompletion: async (id: string, data?: { note?: string | null }) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/bookings/${id}/decline-completion`, {
        method: 'POST',
        headers,
        body: JSON.stringify(data || {})
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to decline completion')
      return json
    },
    requestCancellation: async (id: string, data?: { note?: string | null }) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/bookings/${id}/request-cancellation`, {
        method: 'POST',
        headers,
        body: JSON.stringify(data || {})
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to request cancellation')
      return json
    },
    approveCancellation: async (id: string, data?: { note?: string | null }) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/bookings/${id}/approve-cancellation`, {
        method: 'POST',
        headers,
        body: JSON.stringify(data || {})
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to approve cancellation')
      return json
    },
    declineCancellation: async (id: string, data?: { note?: string | null }) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/bookings/${id}/decline-cancellation`, {
        method: 'POST',
        headers,
        body: JSON.stringify(data || {})
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to decline cancellation')
      return json
    },
    uploadAgreementPdf: async (id: string, file: File) => {
      const headers = await getAuthHeadersForFormData()
      const formData = new FormData()
      formData.append('agreement_pdf', file)
      const res = await fetch(`${API_BASE_URL}/api/bookings/${id}/agreement-pdf`, {
        method: 'POST',
        headers,
        body: formData,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to upload agreement PDF')
      return json
    },
    delete: async (id: string) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/bookings/${id}`, {
        method: 'DELETE',
        headers
      }).then(res => res.json())
    }
  },

  expertFinance: {
    summary: async (expertId: string) => {
      const headers = await getAuthHeaders()
      const query = serializeQueryParts({ expert_id: expertId, _t: Date.now() })
      const res = await fetch(`${API_BASE_URL}/api/expert/finance/summary?${query}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to load finance summary')
      return json
    }
  },

  institutionFinance: {
    summary: async (institutionId: string) => {
      const headers = await getAuthHeaders()
      const query = serializeQueryParts({ institution_id: institutionId, _t: Date.now() })
      const res = await fetch(`${API_BASE_URL}/api/institution/finance/summary?${query}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to load finance summary')
      return json
    }
  },

  trainingAttendance: {
    get: async (bookingId: string, params?: { from?: string; to?: string }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams(params as Record<string, string>).toString()
      const res = await fetch(
        `${API_BASE_URL}/api/bookings/${bookingId}/attendance${query ? `?${query}` : ''}`,
        { headers }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to load attendance')
      return json
    },
    getSummary: async (bookingId: string) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/bookings/${bookingId}/attendance/summary`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to load attendance summary')
      return json
    },
    createDay: async (bookingId: string, sessionDate: string) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/bookings/${bookingId}/attendance/days`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ session_date: sessionDate })
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to create attendance day')
      return json
    },
    markEntry: async (bookingId: string, dayId: string, attachment?: File | null) => {
      const headers = attachment ? await getAuthHeadersForFormData() : await getAuthHeaders()
      const body = attachment
        ? (() => {
            const fd = new FormData()
            fd.append('attendance_attachment', attachment)
            return fd
          })()
        : undefined
      const res = await fetch(
        `${API_BASE_URL}/api/bookings/${bookingId}/attendance/days/${dayId}/entry?client_date=${localDateStr()}`,
        { method: 'POST', headers, body }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to mark entry')
      return json
    },
    markExit: async (bookingId: string, dayId: string, attachment?: File | null) => {
      const headers = attachment ? await getAuthHeadersForFormData() : await getAuthHeaders()
      const body = attachment
        ? (() => {
            const fd = new FormData()
            fd.append('attendance_attachment', attachment)
            return fd
          })()
        : undefined
      const res = await fetch(
        `${API_BASE_URL}/api/bookings/${bookingId}/attendance/days/${dayId}/exit`,
        { method: 'POST', headers, body }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to mark exit')
      return json
    },
    correct: async (
      bookingId: string,
      dayId: string,
      body: { expert_entry_at?: string; expert_exit_at?: string }
    ) => {
      const headers = await getAuthHeaders()
      const res = await fetch(
        `${API_BASE_URL}/api/bookings/${bookingId}/attendance/days/${dayId}/correct`,
        { method: 'PUT', headers, body: JSON.stringify({ ...body, client_date: localDateStr() }) }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to correct attendance')
      return json
    },
    approve: async (bookingId: string, dayId: string) => {
      const headers = await getAuthHeaders()
      const res = await fetch(
        `${API_BASE_URL}/api/bookings/${bookingId}/attendance/days/${dayId}/approve`,
        { method: 'PUT', headers }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to approve attendance')
      return json
    },
    dispute: async (bookingId: string, dayId: string, disputeReason: string) => {
      const headers = await getAuthHeaders()
      const res = await fetch(
        `${API_BASE_URL}/api/bookings/${bookingId}/attendance/days/${dayId}/dispute`,
        { method: 'PUT', headers, body: JSON.stringify({ dispute_reason: disputeReason }) }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to dispute attendance')
      return json
    },
    editTimes: async (
      bookingId: string,
      dayId: string,
      body: { effective_entry_at: string; effective_exit_at: string; approve?: boolean }
    ) => {
      const headers = await getAuthHeaders()
      const res = await fetch(
        `${API_BASE_URL}/api/bookings/${bookingId}/attendance/days/${dayId}/times`,
        { method: 'PUT', headers, body: JSON.stringify(body) }
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to update times')
      return json
    }
  },

  ratings: {
    getAll: async (params?: { expert_id?: string; institution_id?: string; booking_id?: string }) => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams(params as any).toString()
      return fetch(`${API_BASE_URL}/api/ratings${query ? `?${query}` : ''}`, { headers }).then(res => res.json())
    },
    create: async (data: any) => {
      const headers = await getAuthHeaders()
      return fetch(`${API_BASE_URL}/api/ratings`, {
        method: 'POST',
        headers,
        body: JSON.stringify(data)
      }).then(res => res.json())
    }
  }
  ,
  studentFeedback: {
    getByExpertName: async (expertName: string, limit = 20) => {
      const headers = await getAuthHeaders()
      const q = new URLSearchParams({ expertName, limit: String(limit), _t: Date.now().toString() }).toString()
      return fetch(`${API_BASE_URL}/api/student/feedback/by-expert?${q}`, { headers }).then(res => res.json())
    }
  }
  ,
  students: {
    me: async () => {
      const headers = await getAuthHeaders()
      const query = new URLSearchParams({ _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/students/me?${query}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to fetch student profile')
      return json
    },
    getAll: async (params?: { page?: number; limit?: number; search?: string }) => {
      const headers = await getAuthHeaders()
      const query = serializeQueryParts({ ...(params || {}), _t: Date.now() })
      const res = await fetch(`${API_BASE_URL}/api/students${query ? `?${query}` : ''}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to fetch students')
      return json
    },
    create: async (data: any) => {
      // This method is not used for multipart (handled inline via fetch in the page)
      // Keep JSON variant for potential headless usage
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/students`, { method: 'POST', headers, body: JSON.stringify(data) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to create student profile')
      return json
    },
    update: async (id: string, data: any) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/students/${id}`, { method: 'PUT', headers, body: JSON.stringify(data) })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to update student profile')
      return json
    }
  }
  ,
  superadmin: {
    deleteExpert: async (id: string) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/superadmin/profiles/experts/${id}`, {
        method: 'DELETE',
        headers,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to delete expert')
      return json
    },
    deleteInstitution: async (id: string) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/superadmin/profiles/institutions/${id}`, {
        method: 'DELETE',
        headers,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to delete institution')
      return json
    },
    deleteStudent: async (id: string) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/superadmin/profiles/students/${id}`, {
        method: 'DELETE',
        headers,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to delete student')
      return json
    },
    getCustomDomains: async () => {
      const headers = await getAuthHeaders()
      const q = new URLSearchParams({ _t: Date.now().toString() }).toString()
      const res = await fetch(`${API_BASE_URL}/api/superadmin/custom-domains?${q}`, { headers })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to load custom domains')
      return json as any[]
    },
    createExpertMultipart: async (formData: FormData) => {
      const headers = await getAuthHeadersForFormData()
      const res = await fetch(`${API_BASE_URL}/api/superadmin/experts`, {
        method: 'POST',
        headers,
        body: formData,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Failed to create expert')
      return json
    },
    bulkImportExperts: async (body: Record<string, unknown>) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/superadmin/experts/bulk-import`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Bulk import failed')
      return json
    },
    bulkImportStudents: async (body: Record<string, unknown>) => {
      const headers = await getAuthHeaders()
      const res = await fetch(`${API_BASE_URL}/api/superadmin/students/bulk-import`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || 'Bulk import failed')
      return json
    },
  },
}
