const TOKEN_KEY = "lbstimn_token";
const REQUEST_TIMEOUT_MS = 20000;

// Read API Base from Vite environment or default to relative /api for proxy/single-origin deployments
const getApiBase = () => {
  const envUrl = import.meta.env.VITE_API_URL;
  if (envUrl && envUrl.trim()) {
    const base = envUrl.trim().replace(/\/+$/, '');
    return base.endsWith('/api') ? base : `${base}/api`;
  }
  if (import.meta.env.PROD) throw new Error('VITE_API_URL must be set to the deployed HTTPS API URL before the production build.');
  return "/api";
};

export const normalizeDocumentUrl = (value) => {
  const input = String(value || "").trim();
  if (!input) return "";

  try {
    const apiOrigin = new URL(getApiBase(), window.location.origin).origin;
    const url = input.startsWith("/")
      ? new URL(input, apiOrigin)
      : new URL(/^[a-z][a-z\d+.-]*:/i.test(input) ? input : `https://${input}`);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
};

export const getToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch (e) {
    return "";
  }
};

export const setToken = (token) => {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch (e) {}
};

export const hasToken = () => !!getToken();

async function request(path, options = {}) {
  const base = getApiBase();
  const url = `${base}/${path.replace(/^\/+/, "")}`;
  const headers = {
    Accept: "application/json",
    ...options.headers
  };

  const token = getToken();
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  if (options.body && typeof options.body === "object" && !(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(options.body);
  }

  const controller = new AbortController();
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : REQUEST_TIMEOUT_MS;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  let text;
  try {
    res = await fetch(url, {
      ...options,
      headers,
      signal: controller.signal
    });
    text = await res.text();
  } catch (err) {
    let isSameOrigin = true;
    try {
      const targetOrigin = new URL(url, window.location.origin).origin;
      isSameOrigin = targetOrigin === window.location.origin;
    } catch {
      isSameOrigin = url.startsWith('/');
    }
    const message = controller.signal.aborted
      ? `The server took too long to respond (${timeoutMs / 1000}s). Your changes are still on screen — please retry.`
      : (typeof navigator !== 'undefined' && navigator.onLine === false)
        ? 'You appear to be offline. Check your internet connection and tap Retry — your changes are safe on screen.'
        : isSameOrigin
          ? 'Could not reach the portal server right now. Check your internet connection and tap Retry — your changes are still on screen.'
          : `Could not reach the API server (${url}). Please check your connection and try again.`;
    const customErr = new Error(message);
    customErr.code = controller.signal.aborted ? 408 : 0;
    customErr.isNetworkError = true;
    customErr.cause = err;
    throw customErr;
  } finally {
    clearTimeout(timeoutId);
  }

  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (e) {
      if (res.ok) throw new Error(`Server returned an unexpected response (HTTP ${res.status}). Please retry.`);
    }
  }

  if (!res.ok) {
    let friendly = (data && (data.message || data.error)) || (text && !text.startsWith("<") ? text.trim() : '');
    if (friendly && /SQLSTATE\[|Unknown column|Column not found|PDOException/i.test(String(friendly))) {
      console.error('Sanitized backend SQL error:', friendly);
      friendly = 'Something went wrong while loading data. Please retry.';
    }
    if (res.status === 401) {
      friendly = friendly || 'Your session has expired. Please sign in again.';
    } else if (res.status === 403) {
      friendly = friendly || 'You do not have permission to perform this action.';
    } else if (res.status >= 500 && !friendly) {
      friendly = `Server error (HTTP ${res.status}). Please try again in a moment.`;
    } else if (!friendly) {
      friendly = `Request failed (HTTP ${res.status}).`;
    }
    const err = new Error(friendly);
    err.code = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

function recordList(data, resource) {
  const list = Array.isArray(data) ? data : data?.data;
  if (!Array.isArray(list)) {
    throw new Error(`The server returned an invalid ${resource} list.`);
  }
  return list.filter(record => record != null);
}

function normalizeCourseContent(record) {
  if (!record || typeof record !== "object") return record;
  return {
    ...record,
    title: record.title ?? record.module_title ?? record.moduleTitle ?? "",
    topic: record.topic ?? record.topic_title ?? record.topicTitle ?? "",
    content: record.content ?? record.description ?? "",
    module_no: record.module_no ?? record.moduleNo ?? record.content_order ?? record.contentOrder ?? 1,
    order_index: record.order_index ?? record.content_order ?? record.contentOrder ?? 1
  };
}

function courseContentPayload(data) {
  return {
    ...data,
    course_id: data.course_id ?? data.courseId,
    module_title: data.module_title ?? data.moduleTitle ?? data.title,
    topic_title: data.topic_title ?? data.topicTitle ?? data.topic,
    content_order: data.content_order ?? data.contentOrder ?? data.order_index ?? data.module_no,
    description: data.description ?? data.content
  };
}

function normalizeCourseSyllabus(record) {
  if (!record || typeof record !== "object") return record;
  return {
    ...record,
    document_url: record.document_url || record.file_url || record.fileUrl || "",
    description: record.description || record.summary || "",
    file_name: record.file_name ?? record.fileName ?? "",
    file_size: record.file_size ?? record.fileSize ?? 0,
    file_type: record.file_type ?? record.fileType ?? ""
  };
}

function courseSyllabusPayload(data) {
  return {
    ...data,
    course_id: data.course_id ?? data.courseId,
    summary: data.description ?? data.summary,
    file_url: data.document_url ?? data.fileUrl ?? data.file_url
  };
}

function normalizeCourseNote(record) {
  if (!record || typeof record !== "object") return record;
  return {
    ...record,
    content: record.content || record.notes_content || record.notesContent || "",
    attachment_url: record.attachment_url || record.file_url || record.fileUrl || "",
    file_name: record.file_name ?? record.fileName ?? "",
    file_size: record.file_size ?? record.fileSize ?? 0,
    file_type: record.file_type ?? record.fileType ?? ""
  };
}

function courseNotePayload(data) {
  return {
    ...data,
    course_id: data.course_id ?? data.courseId,
    notes_content: data.content ?? data.notesContent ?? data.notes_content,
    file_url: data.attachment_url ?? data.fileUrl ?? data.file_url
  };
}

export const api = {
  // Authentication
  async login(username, password) {
    const res = await request("/auth/login", {
      method: "POST",
      body: { username, password }
    });
    if (res && res.token) {
      setToken(res.token);
    }
    return res;
  },

  logout() {
    setToken("");
    try {
      localStorage.removeItem("lbstimn_user");
    } catch (e) {}
  },

  async getMe() {
    return request("/auth/me", { method: "GET" });
  },

  async getStudentPortalData() {
    const data = await request("/student-portal", { method: "GET" });
    if (!data || !data.student || !Array.isArray(data.enrollments) || !Array.isArray(data.attendance) || !Array.isArray(data.payments)) {
      throw new Error("The server returned incomplete student portal data.");
    }
    return data;
  },

  // Health check
  async health() {
    return request("/health", { method: "GET" });
  },

  // Enquiries
  async getEnquiries() {
    const data = await request("/enquiries", { method: "GET" });
    return recordList(data, "enquiries");
  },

  async createEnquiry(enquiryData) {
    return request("/enquiries", {
      method: "POST",
      body: enquiryData
    });
  },

  async bulkCreateEnquiries(leads) {
    return request("/enquiries/bulk", {
      method: "POST",
      body: { leads }
    });
  },

  async updateEnquiry(id, patch) {
    return request(`/enquiries/${id}`, {
      method: "PATCH",
      body: patch
    });
  },

  async deleteEnquiry(id) {
    return request(`/enquiries/${id}`, {
      method: "DELETE"
    });
  },

  async confirmEnquiry(id) {
    return request(`/enquiries/${id}/confirm`, {
      method: "POST"
    });
  },

  // Remarks
  async getRemarks(enquiryId) {
    const data = await request(`/enquiries/${enquiryId}/remarks`, { method: "GET" });
    return recordList(data, "remarks");
  },

  async addRemark(enquiryId, text, author) {
    return request(`/enquiries/${enquiryId}/remarks`, {
      method: "POST",
      body: { text, author, remark: text }
    });
  },

  async getLeadOutcomes(enquiryId) {
    const data = await request(`/enquiries/${enquiryId}/outcomes`, { method: "GET" });
    return recordList(data, "lead outcomes");
  },

  async logLeadOutcome(enquiryId, payload) {
    return request(`/enquiries/${enquiryId}/outcomes`, {
      method: "POST",
      body: payload
    });
  },

  async bulkActionEnquiries(payload) {
    return request("/enquiries/bulk-action", {
      method: "POST",
      body: payload
    });
  },

  async getLeadAssignmentSettings() {
    return request("/settings/lead-assignment", { method: "GET" });
  },

  async updateLeadAssignmentSettings(payload) {
    return request("/settings/lead-assignment", {
      method: "PATCH",
      body: payload
    });
  },

  // Fees
  async getFees() {
    const data = await request("/fees", { method: "GET" });
    return recordList(data, "payments");
  },

  async createFee(feeData) {
    return request("/fees", {
      method: "POST",
      body: feeData
    });
  },

  async updateFee(id, patch) {
    return request(`/fees/${id}`, {
      method: "PATCH",
      body: patch
    });
  },

  async deleteFee(id, reason = "") {
    return request(`/fees/${id}`, {
      method: "DELETE",
      body: reason ? { reason } : {}
    });
  },

  async voidFee(id, reason) {
    return request(`/fees/${id}/void`, {
      method: "POST",
      body: { reason }
    });
  },

  // Structured Student Installment Scheduler
  async getInstallments(filters = {}) {
    const params = new URLSearchParams();
    if (filters.studentId) params.append("student_id", filters.studentId);
    if (filters.enrollmentId) params.append("enrollment_id", filters.enrollmentId);
    if (filters.status && filters.status !== "All") params.append("status", filters.status);
    const qs = params.toString();
    const data = await request(`/installments${qs ? `?${qs}` : ""}`, { method: "GET" });
    return Array.isArray(data) ? data : (data?.installments || []);
  },
  async saveInstallments(payload) {
    return request("/installments", {
      method: "POST",
      body: payload
    });
  },
  async updateInstallment(id, patch) {
    return request(`/installments/${id}`, {
      method: "PATCH",
      body: patch
    });
  },
  async deleteInstallment(id) {
    return request(`/installments/${id}`, {
      method: "DELETE"
    });
  },

  // Expenses
  async getExpenses() {
    const data = await request("/expenses", { method: "GET" });
    return recordList(data, "expenses");
  },
  async getExpenseCategories() {
    const data = await request("/expenses/categories", { method: "GET" });
    return recordList(data, "expense categories");
  },
  async createExpense(data) {
    return request("/expenses", { method: "POST", body: data });
  },
  async updateExpense(id, patch) {
    return request(`/expenses/${id}`, { method: "PUT", body: patch });
  },
  async deleteExpense(id) {
    return request(`/expenses/${id}`, { method: "DELETE" });
  },
  async createExpenseCategory(data) {
    return request("/expenses/categories", { method: "POST", body: data });
  },
  async updateExpenseCategory(id, patch) {
    return request(`/expenses/categories/${id}`, { method: "PATCH", body: patch });
  },
  async deleteExpenseCategory(id) {
    return request(`/expenses/categories/${id}`, { method: "DELETE" });
  },
  async getExpenseReceipt(id, fallbackName = "receipt") {
    const response = await fetch(`${getApiBase()}/expenses/${encodeURIComponent(id)}/receipt`, {
      headers: { Authorization: `Bearer ${getToken()}` }
    });
    if (!response.ok) {
      let message = `Unable to open the receipt (HTTP ${response.status}).`;
      try {
        const data = await response.json();
        if (data?.message) message = data.message;
      } catch (error) {
        // Keep the HTTP status message when the server does not return JSON.
      }
      const requestError = new Error(message);
      requestError.code = response.status;
      throw requestError;
    }
    const disposition = response.headers.get("Content-Disposition") || "";
    const encodedFilename = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    const quotedFilename = disposition.match(/filename="([^"]+)"/i)?.[1];
    const filename = (encodedFilename && decodeURIComponent(encodedFilename)) || quotedFilename || fallbackName;
    return { blob: await response.blob(), filename };
  },

  // Receipts
  async issueReceipt(paymentId) {
    return request("/receipts", {
      method: "POST",
      body: { paymentId }
    });
  },
  async getReceiptSequenceAudit() {
    return request("/receipts/audit", { method: "GET" });
  },

  
  // Students
  async getStudents() {
    const data = await request("/students", { method: "GET" });
    return recordList(data, "students");
  },
  async searchStudents(q) {
    if (!q || q.trim().length < 1) return [];
    const data = await request(`/search-students?q=${encodeURIComponent(q.trim())}`, { method: "GET" });
    return recordList(data, "student search");
  },
  async createStudent(data) {
    return request("/students", {
      method: "POST",
      body: JSON.stringify(data)
    });
  },
  async updateStudent(id, data) {
    return request(`/students/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data)
    });
  },
  async updateStudentBatchAssignment(id, batchId) {
    return request(`/students/${id}/batch-assignment`, {
      method: "PATCH",
      body: { batchId }
    });
  },
  async deleteStudent(id) {
    return request(`/students/${id}`, { method: "DELETE" });
  },
  async bulkImportStudents(students) {
    return request("/students/bulk", {
      method: "POST",
      body: { students }
    });
  },

  // Enrollments
  async getEnrollments() {
    const data = await request("/enrollments", { method: "GET" });
    return recordList(data, "enrollments");
  },
  async createEnrollment(data) {
    return request("/enrollments", {
      method: "POST",
      body: JSON.stringify(data)
    });
  },
  async updateEnrollment(id, data) {
    return request(`/enrollments/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data)
    });
  },
  async deleteEnrollment(id) {
    return request(`/enrollments/${id}`, { method: "DELETE" });
  },
  async bulkImportEnrollments(enrollments) {
    return request("/enrollments/bulk", {
      method: "POST",
      body: { enrollments }
    });
  },
  async importEnrollmentScheduleAssignments(assignments) {
    return request("/enrollments/batch-assignments/import", {
      method: "POST",
      body: { assignments }
    });
  },
  async updateEnrollmentScheduleAssignment(id, facultyId, batchTime, extra = {}) {
    return request(`/enrollments/${id}/schedule-assignment`, {
      method: "PATCH",
      body: { facultyId, batchTime, ...extra }
    });
  },

  // Users
  async getUsers() {
    const data = await request("/users", { method: "GET" });
    return recordList(data, "users");
  },

  async createUser(userData) {
    return request("/users", {
      method: "POST",
      body: userData
    });
  },

  async updateUser(id, patch) {
    return request(`/users/${id}`, {
      method: "PATCH",
      body: patch
    });
  },

  async getUserAssignedRecords(id) {
    return request(`/users/${id}/assigned-records`, { method: "GET" });
  },

  async deleteUser(id, body = null) {
    return request(`/users/${id}`, {
      method: "DELETE",
      ...(body ? { body } : {})
    });
  },
  async updateMyAvatar(payload) {
    return request("/users/me/avatar", {
      method: "POST",
      body: payload
    });
  },

  // Attendance
  async getAttendance(filters = {}) {
    const params = new URLSearchParams();
    if (filters.staff_id && filters.staff_id !== "All") params.append("staff_id", filters.staff_id);
    if (filters.date && filters.date !== "All") params.append("date", filters.date);
    if (filters.status && filters.status !== "All") params.append("status", filters.status);
    if (filters.q) params.append("q", filters.q);
    const qs = params.toString();
    const query = qs ? `?${qs}` : "";
    const data = await request(`/attendance${query}`, { method: "GET" });
    return recordList(data, "staff attendance");
  },
  async getAttendanceFilterOptions() {
    try {
      return await request("/attendance/options", { method: "GET" });
    } catch (e) {
      return { staff: [], statuses: ['Present', 'Half Day', 'Leave', 'On Leave', 'Absent'], dates: [] };
    }
  },
  async clockIn() {
    return request("/attendance/clock-in", { method: "POST" });
  },
  async clockOut() {
    return request("/attendance/clock-out", { method: "PUT" });
  },
  async adminAddAttendance(data) {
    return request("/attendance/admin-record", { method: "POST", body: data });
  },
  async markLeave(data) {
    return request("/attendance/leave", { method: "POST", body: data });
  },
  async assignStaffLeave(data) {
    return request("/attendance/assign-leave", { method: "POST", body: data });
  },
  async getLeaveRequests() {
    const data = await request("/attendance/leave-requests", { method: "GET" });
    return recordList(data, "staff leave requests");
  },
  async submitLeaveRequest(data) {
    return request("/attendance/leave-requests", { method: "POST", body: data });
  },
  async reviewLeaveRequest(id, status) {
    return request(`/attendance/leave-requests/${id}/review`, {
      method: "POST",
      body: { status }
    });
  },
  async adminUpdateAttendance(id, data) {
    return request(`/attendance/admin-update/${id}`, { method: "PUT", body: data });
  },
  async getAttendanceAuditLogs(filters = {}) {
    const params = new URLSearchParams();
    if (filters.attendance_id) params.append("attendance_id", filters.attendance_id);
    if (filters.staff_id && filters.staff_id !== "All") params.append("staff_id", filters.staff_id);
    const qs = params.toString();
    const query = qs ? `?${qs}` : "";
    const data = await request(`/attendance/audit-logs${query}`, { method: "GET" });
    return recordList(data, "attendance audit logs");
  },

  // Tasks
  async getTasks(filters = {}) {
    const params = new URLSearchParams();
    if (filters.assignedTo && filters.assignedTo !== "All") params.append("assigned_to", filters.assignedTo);
    if (filters.status && filters.status !== "All") params.append("status", filters.status);
    if (filters.q) params.append("q", filters.q);
    const qs = params.toString();
    const query = qs ? `?${qs}` : "";
    const data = await request(`/tasks${query}`, { method: "GET" });
    return recordList(data, "tasks");
  },
  async getTaskFilterOptions() {
    return request("/tasks/options", { method: "GET" });
  },
  async createTask(data) {
    return request("/tasks", {
      method: "POST",
      body: data
    });
  },
  async submitTask(id, data = {}) {
    return request(`/tasks/${id}/submit`, {
      method: "POST",
      body: data
    });
  },
  async checkTaskDeadlines() {
    return request("/tasks/check-deadlines", { method: "POST" });
  },
  async getTaskNotifications(taskId = null) {
    const q = taskId ? `?task_id=${taskId}` : "";
    const data = await request(`/tasks/notifications${q}`, { method: "GET" });
    return recordList(data, "task notifications");
  },
  async updateTask(id, patch) {
    return request(`/tasks/${id}`, {
      method: "PATCH",
      body: patch
    });
  },
  async deleteTask(id) {
    return request(`/tasks/${id}`, { method: "DELETE" });
  },

  // Batches
  async getBatches(dateStr = "", filters = {}) {
    const params = new URLSearchParams();
    if (dateStr) params.append("date", dateStr);
    if (filters.course && filters.course !== "All") params.append("course", filters.course);
    if (filters.faculty && filters.faculty !== "All") params.append("instructor_id", filters.faculty);
    if (filters.status && filters.status !== "All") params.append("status", filters.status);
    if (filters.q) params.append("q", filters.q);
    const qs = params.toString();
    const query = qs ? `?${qs}` : "";
    const data = await request(`/batches${query}`, { method: "GET" });
    return recordList(data, "batches");
  },
  async getBatchFilterOptions() {
    try {
      return await request("/batches/options", { method: "GET" });
    } catch (e) {
      return { courses: [], faculty: [] };
    }
  },
  async createBatch(data) {
    return request("/batches", {
      method: "POST",
      body: data
    });
  },
  async updateBatch(id, patch) {
    return request(`/batches/${id}`, {
      method: "PATCH",
      body: patch
    });
  },
  async deleteBatch(id) {
    return request(`/batches/${id}`, { method: "DELETE" });
  },
  async getBatchStudents(id) {
    return request(`/batches/${encodeURIComponent(id)}/students`, { method: "GET" });
  },
  async previewCsvStudentImport(rows) {
    return request("/students/import-csv/preview", {
      method: "POST",
      body: { rows }
    });
  },
  async commitCsvStudentImport(rows) {
    return request("/students/import-csv/commit", {
      method: "POST",
      body: { rows }
    });
  },

  // Check Phone Duplicate (Phase 2.2)
  async checkPhone(phone) {
    if (!phone) return null;
    try {
      return await request(`/enquiries/check-phone?phone=${encodeURIComponent(phone.trim())}`, { method: "GET" });
    } catch (e) {
      return null;
    }
  },

  // Course Management (Phase 2.3 & Phase 4)
  async getCourses() {
    const data = await request("/courses", { method: "GET" });
    return recordList(data, "courses");
  },
  async createCourse(data) {
    return request("/courses", { method: "POST", body: data });
  },
  async updateCourse(id, patch) {
    return request(`/courses/${id}`, { method: "PATCH", body: patch });
  },
  async deleteCourse(id) {
    return request(`/courses/${id}`, { method: "DELETE" });
  },

  // Course Content Modules (Phase 4)
  async getCourseContent(courseId = null) {
    const q = courseId ? `?course_id=${courseId}` : "";
    const data = await request(`/course-content${q}`, { method: "GET" });
    return recordList(data, "course content").map(normalizeCourseContent);
  },
  async createCourseContent(data) {
    const record = await request("/course-content", { method: "POST", body: courseContentPayload(data) });
    return normalizeCourseContent(record);
  },
  async updateCourseContent(id, patch) {
    const record = await request(`/course-content/${id}`, { method: "PATCH", body: courseContentPayload(patch) });
    return normalizeCourseContent(record);
  },
  async deleteCourseContent(id) {
    return request(`/course-content/${id}`, { method: "DELETE" });
  },

  // Syllabus (Phase 4)
  async getCourseSyllabus(courseId = null) {
    const q = courseId ? `?course_id=${courseId}` : "";
    const data = await request(`/course-syllabus${q}`, { method: "GET" });
    return recordList(data, "course syllabus").map(normalizeCourseSyllabus);
  },
  async createCourseSyllabus(data) {
    const record = await request("/course-syllabus", { method: "POST", body: courseSyllabusPayload(data) });
    return normalizeCourseSyllabus(record);
  },
  async updateCourseSyllabus(id, patch) {
    const record = await request(`/course-syllabus/${id}`, { method: "PATCH", body: courseSyllabusPayload(patch) });
    return normalizeCourseSyllabus(record);
  },
  async deleteCourseSyllabus(id) {
    return request(`/course-syllabus/${id}`, { method: "DELETE" });
  },

  // Notes (Phase 4)
  async getCourseNotes(courseId = null) {
    const q = courseId ? `?course_id=${courseId}` : "";
    const data = await request(`/course-notes${q}`, { method: "GET" });
    return recordList(data, "course notes").map(normalizeCourseNote);
  },
  async createCourseNotes(data) {
    const record = await request("/course-notes", { method: "POST", body: courseNotePayload(data) });
    return normalizeCourseNote(record);
  },
  async updateCourseNotes(id, patch) {
    const record = await request(`/course-notes/${id}`, { method: "PATCH", body: courseNotePayload(patch) });
    return normalizeCourseNote(record);
  },
  async deleteCourseNotes(id) {
    return request(`/course-notes/${id}`, { method: "DELETE" });
  },

  // Uploaded course materials
  async getCourseResources(courseId) {
    const data = await request(`/course-resources?course_id=${encodeURIComponent(courseId)}`, { method: "GET" });
    return recordList(data, "course materials");
  },
  async uploadCourseResource({ courseId, moduleId, batchId, title, file }) {
    const formData = new FormData();
    formData.append("course_id", String(courseId));
    if (moduleId) formData.append("module_id", String(moduleId));
    if (batchId) formData.append("batch_id", String(batchId));
    if (title?.trim()) formData.append("title", title.trim());
    formData.append("file", file);
    return request("/course-resources/upload", { method: "POST", body: formData });
  },
  async getCourseResourceFile(id, download = false) {
    const base = getApiBase();
    const query = download ? "?download=1" : "";
    const url = `${base}/course-resources/${encodeURIComponent(id)}/file${query}`;
    const headers = {};
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(url, { headers });
    if (!response.ok) {
      const text = await response.text();
      let message = `Request failed (HTTP ${response.status})`;
      try {
        const data = JSON.parse(text);
        message = data.message || message;
      } catch {}
      throw new Error(message);
    }
    return response.blob();
  },
  async deleteCourseResource(id) {
    return request(`/course-resources/${id}`, { method: "DELETE" });
  },

  // Student Attendance (Phase 5)
  async getStudentAttendanceRoster() {
    return request("/student-attendance/roster", { method: "GET" });
  },
  async getStudentAttendance(filters = {}) {
    const params = new URLSearchParams();
    if (filters.date) params.append("date", filters.date);
    if (filters.course && filters.course !== "All") params.append("course", filters.course);
    if (filters.batch_time && filters.batch_time !== "All") params.append("batch_time", filters.batch_time);
    if (filters.student_id) params.append("student_id", filters.student_id);
    if (filters.status && filters.status !== "All") params.append("status", filters.status);
    if (filters.q) params.append("q", filters.q);
    const qs = params.toString();
    const data = await request(`/student-attendance${qs ? '?' + qs : ''}`, { method: "GET" });
    return recordList(data, "student attendance");
  },
  async recordStudentAttendance(data) {
    return request("/student-attendance", { method: "POST", body: data });
  },
  async updateStudentAttendance(id, patch) {
    return request(`/student-attendance/${id}`, { method: "PATCH", body: patch });
  },
  async getStudentAttendanceHistory(studentId) {
    return request(`/student-attendance/history?student_id=${encodeURIComponent(studentId)}`, { method: "GET" });
  },
  async getStudentAttendanceSummary(filters = {}) {
    const params = new URLSearchParams();
    if (filters.month) params.append("month", filters.month);
    if (filters.course && filters.course !== "All") params.append("course", filters.course);
    if (filters.batch_time && filters.batch_time !== "All") params.append("batch_time", filters.batch_time);
    if (filters.faculty && filters.faculty !== "All") params.append("faculty", filters.faculty);
    const qs = params.toString();
    return request(`/student-attendance/summary${qs ? '?' + qs : ''}`, { method: "GET" });
  },

  // Social Media Content Planner (Bonus Feature)
  async getSocialPosts(filters = {}) {
    const params = new URLSearchParams();
    if (filters.platform && filters.platform !== "All") params.append("platform", filters.platform);
    if (filters.status && filters.status !== "All") params.append("status", filters.status);
    if (filters.month) params.append("month", filters.month);
    if (filters.q) params.append("q", filters.q);
    const qs = params.toString();
    const data = await request(`/social-planner${qs ? '?' + qs : ''}`, { method: "GET" });
    return recordList(data, "social planner");
  },
  async createSocialPost(data) {
    return request("/social-planner", { method: "POST", body: data });
  },
  async updateSocialPost(id, patch) {
    return request(`/social-planner/${id}`, { method: "PATCH", body: patch });
  },
  async deleteSocialPost(id) {
    return request(`/social-planner/${id}`, { method: "DELETE" });
  },

  // Calendar events
  async getCalendarEvents(filters = {}) {
    const params = new URLSearchParams();
    if (filters.upcoming) params.append("upcoming", "1");
    if (filters.from) params.append("from", filters.from);
    if (filters.to) params.append("to", filters.to);
    if (filters.limit) params.append("limit", String(filters.limit));
    const qs = params.toString();
    const data = await request(`/calendar${qs ? `?${qs}` : ""}`, { method: "GET" });
    return recordList(data, "calendar events");
  },
  async getCalendarEventUpdates() {
    const data = await request("/calendar/updates", { method: "GET" });
    return recordList(data, "calendar event updates");
  },
  async createCalendarEvent(data) {
    return request("/calendar", { method: "POST", body: data });
  },
  async updateCalendarEvent(id, patch) {
    return request(`/calendar/${id}`, { method: "PATCH", body: patch });
  },
  async deleteCalendarEvent(id) {
    return request(`/calendar/${id}`, { method: "DELETE" });
  },

  // Daily Fee Due Reminders & Student Fee Completion / Ledger
  async getDailyDueFeeReminders() {
    return request("/fees/due-reminders", { method: "GET" });
  },
  async sendFeeReminder(payload) {
    return request("/fees/send-reminder", { method: "POST", body: payload });
  },
  async markFeeComplete(payload) {
    return request("/fees/mark-complete", { method: "POST", body: payload });
  },
  async getStudentFeeLedger(studentId) {
    return request(`/students/${encodeURIComponent(String(studentId || "").trim())}/fee-ledger`, { method: "GET" });
  },
  async getDuplicateStudents() {
    return request("/students/duplicates", { method: "GET" });
  },
  async mergeStudents(payload) {
    return request("/students/merge", { method: "POST", body: payload });
  },

  // 5-Day Consecutive Student Absence Alerts & Unmarked Batches (Phase 5)
  async getStudentAbsentAlerts(minDays = 5) {
    return request(`/student-attendance/absent-alerts?min_days=${encodeURIComponent(minDays)}`, { method: "GET" });
  },
  async sendStudentAbsentAlert(payload) {
    return request("/student-attendance/send-absent-alert", { method: "POST", body: payload });
  },
  async getUnmarkedBatches(date = "") {
    const qs = date ? `?date=${encodeURIComponent(date)}` : "";
    return request(`/student-attendance/unmarked-batches${qs}`, { method: "GET" });
  },
  async getAuditLogs(params = {}) {
    const qs = new URLSearchParams(params).toString();
    return request(`/audit-logs${qs ? `?${qs}` : ""}`, { method: "GET" });
  },

  // Staff Monthly Attendance Report
  async getStaffMonthlyAttendanceReport(month, staffId = null) {
    const params = new URLSearchParams();
    if (month) params.append("month", month);
    if (staffId && staffId !== "All") params.append("staff_id", staffId);
    const qs = params.toString();
    return request(`/attendance/monthly-report${qs ? `?${qs}` : ""}`, { method: "GET" });
  },

  // Public Website Courses Preview
  async getPublicCourses(category = "") {
    const qs = category ? `?category=${encodeURIComponent(category)}` : "";
    return request(`/public/courses${qs}`, { method: "GET" });
  },

  // Online Admissions Review & Approval
  async getAdmissions(status = "") {
    const qs = status && status !== "All" ? `?status=${encodeURIComponent(status)}` : "";
    const data = await request(`/admissions${qs}`, { method: "GET" });
    return recordList(data, "online admissions");
  },
  async getAdmissionDetail(id) {
    return request(`/admissions/${id}`, { method: "GET" });
  },
  async approveAdmission(id, payload = {}) {
    return request(`/admissions/${id}/approve`, {
      method: "POST",
      body: payload
    });
  },
  async rejectAdmission(id, reason = "") {
    return request(`/admissions/${id}/reject`, {
      method: "POST",
      body: { reason, notes: reason }
    });
  },
  async updateAdmissionStatus(id, payload = {}) {
    return request(`/admissions/${id}`, {
      method: "PATCH",
      body: payload
    });
  },
  async deleteAdmission(id) {
    return request(`/admissions/${id}`, { method: "DELETE" });
  },

  // Backwards-compatible aliases
  async getOnlineAdmissions(status = "") {
    return this.getAdmissions(status);
  },
  async getOnlineAdmissionDetail(id) {
    const res = await this.getAdmissionDetail(id);
    return res?.application || res;
  },
  async approveOnlineAdmission(id, payload = {}) {
    return this.approveAdmission(id, payload);
  },
  async rejectOnlineAdmission(id, notes = "") {
    return this.rejectAdmission(id, notes);
  },

  // Website Blog Manager
  async getBlogs() {
    const data = await request("/blogs", { method: "GET" });
    if (Array.isArray(data)) {
      return {
        posts: data,
        counts: {
          total: data.length,
          published: data.filter((p) => p.status === "Published").length,
          draft: data.filter((p) => p.status !== "Published").length
        }
      };
    }
    const posts = Array.isArray(data?.posts)
      ? data.posts
      : (Array.isArray(data?.data) ? data.data : []);
    return {
      posts,
      counts: data?.counts || {
        total: posts.length,
        published: posts.filter((p) => p.status === "Published").length,
        draft: posts.filter((p) => p.status !== "Published").length
      }
    };
  },
  async createBlog(payload) {
    return request("/blogs", {
      method: "POST",
      body: payload
    });
  },
  async updateBlog(id, payload) {
    return request(`/blogs/${id}`, {
      method: "PUT",
      body: payload
    });
  },
  async deleteBlog(id) {
    return request(`/blogs/${id}`, {
      method: "DELETE"
    });
  },
  async uploadBlogImage(fileOrBlob, filename = "cover.png") {
    const formData = new FormData();
    formData.append("image", fileOrBlob, fileOrBlob?.name || filename);
    try {
      return await request("/blogs/upload-image", {
        method: "POST",
        body: formData
      });
    } catch (err) {
      // Fallback directly to upload_blog_image.php if rewrite rule skips custom subpath
      if (err?.code === 404) {
        return request("/upload_blog_image.php", {
          method: "POST",
          body: formData
        });
      }
      throw err;
    }
  },

  // Fast SQL-aggregated Dashboard Summary (cached 90s server-side)
  async getDashboardSummary(params = {}) {
    const qs = new URLSearchParams();
    if (params.month) qs.set('month', String(params.month));
    if (params.course && params.course !== 'All') qs.set('course', String(params.course));
    if (params.nocache) qs.set('nocache', '1');
    const q = qs.toString();
    return request(`dashboard/summary${q ? `?${q}` : ''}`);
  },

  // Personal AI Operations Assistant
  async aiChat(message, sessionId = "") {
    return request("/ai_assistant.php?action=chat", {
      method: "POST",
      body: { message, session_id: sessionId },
      timeoutMs: 95000
    });
  },
  async aiGetHistory(sessionId = "") {
    const qs = sessionId ? `&session_id=${encodeURIComponent(sessionId)}` : "";
    return request(`/ai_assistant.php?action=history${qs}`, { method: "GET" });
  },
  async aiGetJobs() {
    return request("/ai_assistant.php?action=jobs", { method: "GET" });
  },
  async aiToggleJob(jobId, status) {
    return request("/ai_assistant.php?action=toggle_job", {
      method: "POST",
      body: { job_id: jobId, status }
    });
  },
  async aiDeleteJob(jobId) {
    return request("/ai_assistant.php?action=delete_job", {
      method: "POST",
      body: { job_id: jobId }
    });
  },
  async aiRunJobNow(jobId) {
    return request("/ai_assistant.php?action=run_job_now", {
      method: "POST",
      body: { job_id: jobId },
      timeoutMs: 45000
    });
  },
  async aiApproveLog(logId) {
    return request("/ai_assistant.php?action=approve_log", {
      method: "POST",
      body: { log_id: logId }
    });
  },
  async aiRejectLog(logId, reason = "") {
    return request("/ai_assistant.php?action=reject_log", {
      method: "POST",
      body: { log_id: logId, reason }
    });
  }
};

export default api;
