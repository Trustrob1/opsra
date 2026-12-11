/**
 * frontend/src/services/hr.service.js
 * HR-1 — departments and staff records (backend: routers/hr.py). Uses the shared api instance (JWT); org_id is never sent.
 */
import api from './api'

const d = (res) => res.data?.data

export const hrError = (e, fallback = 'Something went wrong. Please try again.') =>
  e?.response?.data?.error?.message ?? e?.response?.data?.detail?.message
  ?? (typeof e?.response?.data?.detail === 'string' ? e.response.data.detail : null) ?? fallback

export const getHrSetup       = () => api.get('/api/v1/hr/setup').then(d)
export const listStaff        = (params) => api.get('/api/v1/hr/staff', { params }).then(d)
export const getStaff         = (id) => api.get(`/api/v1/hr/staff/${id}`).then(d)
export const createStaff      = (body) => api.post('/api/v1/hr/staff', body).then(d)
export const updateStaff      = (id, body) => api.patch(`/api/v1/hr/staff/${id}`, body).then(d)
export const removeStaff      = (id) => api.delete(`/api/v1/hr/staff/${id}`).then(d)
export const linkStaffLogin   = (id, userId) => api.post(`/api/v1/hr/staff/${id}/login`, { user_id: userId }).then(d)
export const deactivateStaff  = (id, body) => api.post(`/api/v1/hr/staff/${id}/deactivate`, body).then(d)
export const reactivateStaff  = (id) => api.post(`/api/v1/hr/staff/${id}/reactivate`, {}).then(d)
export const addStaffRecord   = (id, body) => api.post(`/api/v1/hr/staff/${id}/records`, body).then(d)
export const returnItem       = (id) => api.post(`/api/v1/hr/records/${id}/returned`).then(d)
export const removeRecord     = (id) => api.delete(`/api/v1/hr/records/${id}`).then(d)
export const getRecordFile    = (id) => api.get(`/api/v1/hr/records/${id}/file`).then(d)
export const uploadHrFile     = (file) => { const f = new FormData(); f.append('file', file); return api.post('/api/v1/hr/files', f).then(d) }
export const saveDepartment   = (id, body) => (id ? api.patch(`/api/v1/hr/departments/${id}`, body) : api.post('/api/v1/hr/departments', body)).then(d)
export const addUsualDepartments = () => api.post('/api/v1/hr/departments/usual').then(d)

// HR-2 — roster, time off and requests (backend: routers/hr_time.py)
export const getHrMe        = () => api.get('/api/v1/hr/me').then(d)
export const getHrTeam      = () => api.get('/api/v1/hr/team').then(d)
export const getHrToday     = () => api.get('/api/v1/hr/today').then(d)
export const getRoster      = (department_id, week) => api.get('/api/v1/hr/roster', { params: { department_id, ...(week ? { week } : {}) } }).then(d)
export const setRosterCell  = (body) => api.put('/api/v1/hr/roster/cell', body).then(d)
export const copyRosterWeek = (department_id, week) => api.post('/api/v1/hr/roster/copy', { department_id, week }).then(d)
export const publishRoster  = (department_id, week, notify) => api.post('/api/v1/hr/roster/publish', { department_id, week, notify }).then(d)
export const listRequests   = (params) => api.get('/api/v1/hr/requests', { params }).then(d)
export const getAway        = (month) => api.get('/api/v1/hr/away', { params: month ? { month } : {} }).then(d)
export const checkLeave     = (body) => api.post('/api/v1/hr/requests/check', body).then(d)
export const createRequest  = (body) => api.post('/api/v1/hr/requests', body).then(d)
export const decideRequest  = (id, approve, note) => api.post(`/api/v1/hr/requests/${id}/decide`, { approve, note: note || null }).then(d)
export const answerSwap     = (id, yes) => api.post(`/api/v1/hr/requests/${id}/colleague`, { yes }).then(d)
export const cancelRequest  = (id) => api.post(`/api/v1/hr/requests/${id}/cancel`).then(d)
export const getRequestFile = (id) => api.get(`/api/v1/hr/requests/${id}/file`).then(d)
export const getMyWork      = (week) => api.get('/api/v1/hr/my', { params: week ? { week } : {} }).then(d)
export const getSwapChoices = (day) => api.get('/api/v1/hr/my/swap', { params: { day } }).then(d)
export const uploadMyFile   = (file) => { const f = new FormData(); f.append('file', file); return api.post('/api/v1/hr/my/files', f).then(d) }
export const getLeaveSettings = () => api.get('/api/v1/hr/leave-settings').then(d)
export const saveLeaveType  = (id, body) => (id ? api.patch(`/api/v1/hr/leave-types/${id}`, body) : api.post('/api/v1/hr/leave-types', body)).then(d)
export const saveLeaveRules = (body) => api.put('/api/v1/hr/leave-rules', body).then(d)
export const addHoliday     = (body) => api.post('/api/v1/hr/holidays', body).then(d)
export const removeHoliday  = (id) => api.delete(`/api/v1/hr/holidays/${id}`).then(d)
export const getStaffTime   = (id) => api.get(`/api/v1/hr/staff/${id}/time`).then(d)

// HR-3 — clock in and out, attendance and handover (backend: routers/hr_attendance.py)
export const getMyClock      = () => api.get('/api/v1/hr/my/clock').then(d)
export const clockIn         = (code) => api.post('/api/v1/hr/my/clock-in', { code: code || null }).then(d)
export const clockOut        = (body) => api.post('/api/v1/hr/my/clock-out', body).then(d)
export const receiveHandover = (id, problem) => api.post(`/api/v1/hr/handovers/${id}/receive`, { problem: problem || null }).then(d)
export const getClockCode    = () => api.get('/api/v1/hr/code').then(d)
export const getOnDuty       = () => api.get('/api/v1/hr/attendance/today').then(d)
export const getAttendance   = (params) => api.get('/api/v1/hr/attendance', { params }).then(d)
export const getPersonMonth  = (id, month) => api.get(`/api/v1/hr/attendance/${id}`, { params: { month } }).then(d)
export const exportAttendance = (params) => api.get('/api/v1/hr/attendance/export', { params, responseType: 'blob' }).then((r) => r.data)
export const markAttendance  = (body) => api.post('/api/v1/hr/attendance/mark', body).then(d)
export const saveAttendanceRules = (body) => api.put('/api/v1/hr/attendance-rules', body).then(d)
export const getHandovers    = (department_id, day) => api.get('/api/v1/hr/handovers', { params: { department_id, ...(day ? { day } : {}) } }).then(d)
export const saveChecklist   = (body) => api.put('/api/v1/hr/handover-checklist', body).then(d)
export const addIssue        = (body) => api.post('/api/v1/hr/issues', body).then(d)
export const doneIssue       = (id) => api.post(`/api/v1/hr/issues/${id}/done`).then(d)

// HR-4 — salary advances and fixing a missed clock-in (backend: routers/hr_advances.py, routers/hr_attendance.py)
export const getMyAdvances   = () => api.get('/api/v1/hr/my/advances').then(d)
export const askAdvance      = (body) => api.post('/api/v1/hr/advances', body).then(d)
export const getAdvances     = (params) => api.get('/api/v1/hr/advances', { params }).then(d)
export const exportAdvances  = () => api.get('/api/v1/hr/advances/export', { responseType: 'blob' }).then((r) => r.data)
export const advanceStep     = (id, step, body) => api.post(`/api/v1/hr/advances/${id}/${step}`, body || {}).then(d)
export const getMyTimeFixes  = () => api.get('/api/v1/hr/my/time-fixes').then(d)
export const askTimeFix      = (body) => api.post('/api/v1/hr/my/time-fixes', body).then(d)
export const getTimeFixes    = () => api.get('/api/v1/hr/time-fixes').then(d)
export const decideTimeFix   = (id, body) => api.post(`/api/v1/hr/time-fixes/${id}/decide`, body).then(d)
