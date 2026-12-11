import React, { useState, useEffect } from 'react';
import Icon from '../components/Icons';
import api from '../services/api';
import ConfirmDialog from '../components/ConfirmDialog';
import ToastContainer from '../components/ToastContainer';
import { useToast } from '../hooks/useToast';
import { initials, avColor } from '../utils/helpers';
import { AVAILABLE_MENUS } from '../utils/permissions';

export default function UserManagementPage({ currentUser, onUpdateUser }) {
  const [users, setUsers] = useState([]);
  const [students, setStudents] = useState([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const { toasts, addToast } = useToast();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  
  const [formData, setFormData] = useState({
    username: '',
    fullName: '',
    role: 'counselor',
    menuPermissions: ['enquiries', 'payments', 'students', 'student_attendance', 'attendance', 'tasks', 'batches', 'course_content', 'social_planner'],
    studentId: '',
    password: '',
    profilePhotoUrl: ''
  });

  const [confirmDialog, setConfirmDialog] = useState({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {}
  });

  const loadUsers = async () => {
    setLoading(true);
    try {
      const data = await api.getUsers();
      setUsers(data || []);
    } catch (err) {
      addToast(err.message || 'Failed to load users', true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
    loadStudents();
  }, []);

  const loadStudents = async () => {
    setStudentsLoading(true);
    try {
      setStudents(await api.getStudents());
    } catch (err) {
      addToast(err.message || 'Failed to load student records.', true);
    } finally {
      setStudentsLoading(false);
    }
  };

  const handleOpenModal = (user = null) => {
    if (user) {
      setEditingUser(user);
      const userRole = String(user.role || 'counselor').toLowerCase();
      const existingPerms = user.menuPermissionsConfigured
        ? (user.menuPermissions || [])
        : (userRole === 'teacher' || userRole === 'faculty')
          ? ['attendance', 'student_attendance', 'batches', 'tasks', 'course_content']
          : ['enquiries', 'payments', 'students', 'student_attendance', 'attendance', 'tasks', 'batches', 'course_content', 'social_planner'];

      setFormData({
        username: user.username,
        fullName: user.fullName,
        role: userRole,
        menuPermissions: existingPerms,
        studentId: user.studentId || '',
        password: '',
        profilePhotoUrl: user.profilePhotoUrl || ''
      });
    } else {
      setEditingUser(null);
      setFormData({
        username: '',
        fullName: '',
        role: 'counselor',
        menuPermissions: ['enquiries', 'payments', 'students', 'student_attendance', 'attendance', 'tasks', 'batches', 'course_content', 'social_planner'],
        studentId: '',
        password: '',
        profilePhotoUrl: ''
      });
    }
    setIsModalOpen(true);
  };

  const toggleMenuPermission = (menuId) => {
    setFormData(prev => {
      const current = prev.menuPermissions || [];
      const next = current.includes(menuId)
        ? current.filter(id => id !== menuId)
        : [...current, menuId];
      return { ...prev, menuPermissions: next };
    });
  };

  const handleCloseModal = () => {
    setIsModalOpen(false);
    setEditingUser(null);
  };

  const handleSaveUser = async (e) => {
    e.preventDefault();
    if (!formData.username || !formData.fullName || !formData.role) {
      addToast("Please fill all required fields.", true);
      return;
    }
    if (!editingUser && !formData.password) {
      addToast("Password is required for new users.", true);
      return;
    }
    if (formData.password && formData.password.length < 8) {
      addToast("Passwords must contain at least 8 characters.", true);
      return;
    }
    if (formData.role === 'student' && !formData.studentId) {
      addToast("Select the student record to link to this account.", true);
      return;
    }

    try {
      if (editingUser) {
        const patch = {
          fullName: formData.fullName,
          role: formData.role,
          menuPermissions: ['admin', 'student'].includes(formData.role) ? null : (formData.menuPermissions || []),
          profilePhotoUrl: formData.profilePhotoUrl || null
        };
        if (formData.role === 'student') patch.studentId = formData.studentId;
        if (formData.password) patch.password = formData.password;
        
        const updated = await api.updateUser(editingUser.id, patch);
        addToast("User updated successfully.");
        
        // If updating own profile, update global auth context
        if (String(editingUser.id) === String(currentUser?.id) && onUpdateUser) {
          onUpdateUser({
            ...currentUser,
            name: updated.fullName || formData.fullName,
            role: updated.role || formData.role,
            menuPermissions: patch.menuPermissions,
            menuPermissionsConfigured: updated.menuPermissionsConfigured,
            studentId: updated.studentId,
            profilePhotoUrl: patch.profilePhotoUrl
          });
        }
      } else {
        await api.createUser({
          ...formData,
          menuPermissions: ['admin', 'student'].includes(formData.role) ? null : (formData.menuPermissions || [])
        });
        addToast("User created successfully.");
      }
      handleCloseModal();
      loadUsers();
    } catch (err) {
      addToast(err.message || "Failed to save user.", true);
    }
  };

  const handleToggleUserActive = (user) => {
    const nextIsActive = !user.isActive;
    if (!nextIsActive && String(user.id) === String(currentUser?.id)) {
      addToast("You cannot deactivate your own account.", true);
      return;
    }

    setConfirmDialog({
      isOpen: true,
      title: nextIsActive ? "Reactivate User" : "Deactivate User",
      message: nextIsActive
        ? `Allow ${user.fullName} to sign in again?`
        : `Prevent ${user.fullName} from signing in? Historical records will be preserved.`,
      onConfirm: async () => {
        try {
          await api.updateUser(user.id, { isActive: nextIsActive });
          addToast(nextIsActive ? "User account reactivated." : "User account deactivated.");
          loadUsers();
        } catch (err) {
          addToast(err.message || "Failed to update user status.", true);
        } finally {
          setConfirmDialog(prev => ({ ...prev, isOpen: false }));
        }
      }
    });
  };

  return (
    <section>
      <div className="page-head">
        <div>
          <h2>User Management</h2>
          <p>Manage admin, staff, and linked student portal accounts.</p>
        </div>
        <button className="btn primary" onClick={() => handleOpenModal()}>
          <span className="ic"><Icon name="userPlus" size={18} /></span> Add User
        </button>
      </div>

      <div className="card section">
        <div className="table-responsive tbl-scroll">
          <table className="mobile-card-stack">
            <thead>
              <tr>
                <th scope="col">User</th>
                <th scope="col">Username</th>
                <th scope="col">Role</th>
                <th scope="col">Created Date</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr className="empty-row">
                  <td colSpan="5">
                    <div className="skel" style={{ height: '160px' }} />
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr className="empty-row">
                  <td colSpan="5">
                    <div className="empty">
                      <b>No users found</b>
                    </div>
                  </td>
                </tr>
              ) : (
                users.map(u => {
                  const roleRaw = u.role || u.designation || u.role_name || '';
                  const roleDisplay = roleRaw 
                    ? roleRaw.charAt(0).toUpperCase() + roleRaw.slice(1).toLowerCase() 
                    : (u.username?.toLowerCase() === 'palwasha' ? 'Teacher' : 'Staff');
                  const roleSlug = (roleRaw || 'staff').toLowerCase();

                  return (
                    <tr key={u.id}>
                      <td data-label="User" data-card-primary>
                        <div className="person">
                          <span className="av" style={u.profilePhotoUrl ? { background: `url(${u.profilePhotoUrl}) center/cover no-repeat`, color: 'transparent' } : { background: avColor(u.fullName) }}>
                            {initials(u.fullName)}
                          </span>
                          <span>
                            <b>{u.fullName}</b>
                            {u.role === 'student' && u.studentId && <small className="muted">Student ID: {u.studentId}</small>}
                          </span>
                        </div>
                      </td>
                      <td data-label="Username">{u.username}</td>
                      <td data-label="Role">
                        <span className={`pill s-${roleSlug}`}>{roleDisplay}</span>
                        <small className={`user-account-status ${u.isActive ? 'active' : 'inactive'}`}>{u.isActive ? 'Active' : 'Inactive'}</small>
                      </td>
                      <td data-label="Created Date">{new Date(u.createdAt).toLocaleDateString()}</td>
                      <td data-label="Action" data-card-actions>
                        <div className="acts">
                          <button className="btn sm" onClick={() => handleOpenModal(u)}>
                            <Icon name="edit" size={15} /> Edit
                          </button>
                          <button
                            className={`btn sm ${u.isActive ? 'danger' : ''}`}
                            type="button"
                            onClick={() => handleToggleUserActive(u)}
                            disabled={u.isActive && String(u.id) === String(currentUser?.id)}
                            title={u.isActive && String(u.id) === String(currentUser?.id) ? "Cannot deactivate yourself" : (u.isActive ? "Deactivate user" : "Reactivate user")}
                          >
                            {u.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* User Form Modal */}
      {isModalOpen && (
        <div className="overlay" onMouseDown={(e) => e.target.className === 'overlay' && handleCloseModal()}>
          <div 
            className="modal" 
            role="dialog" 
            aria-modal="true" 
            style={{ 
              maxWidth: '480px', 
              maxHeight: '90vh', 
              display: 'flex', 
              flexDirection: 'column' 
            }}
          >
            <header style={{ flexShrink: 0 }}>
              <div className="t">
                <h3>{editingUser ? 'Edit User' : 'Add New User'}</h3>
              </div>
              <button type="button" className="icon-btn" onClick={handleCloseModal} aria-label="Close">
                <Icon name="x" size={20} />
              </button>
            </header>
            <div 
              className="form-body" 
              style={{ 
                overflowY: 'auto', 
                flex: 1, 
                minHeight: 0, 
                maxHeight: 'calc(90vh - 130px)' 
              }}
            >
              <form id="user-form" onSubmit={handleSaveUser} className="fgrid">
                <div className="fld full">
                  <label>Full Name <em>*</em></label>
                  <input 
                    className="input" 
                    value={formData.fullName} 
                    onChange={e => setFormData({...formData, fullName: e.target.value})} 
                    required 
                  />
                </div>
                <div className="fld full">
                  <label>Username <em>*</em></label>
                  <input 
                    className="input" 
                    value={formData.username} 
                    onChange={e => setFormData({...formData, username: e.target.value})} 
                    disabled={!!editingUser}
                    required 
                  />
                  {editingUser && <small className="muted">Username cannot be changed.</small>}
                </div>
                <div className="fld full">
                  <label>Role <em>*</em></label>
                  <select 
                    className="select" 
                    value={formData.role} 
                    onChange={e => setFormData({...formData, role: e.target.value})}
                  >
                    <option value="admin">Admin</option>
                    <option value="faculty">Faculty</option>
                    <option value="teacher">Teacher</option>
                    <option value="receptionist">Receptionist</option>
                    <option value="counselor">Counselor</option>
                    <option value="staff">Staff</option>
                    <option value="user">User</option>
                    <option value="student">Student</option>
                  </select>
                </div>
                {formData.role === 'student' && (
                  <div className="fld full">
                    <label>Linked student record <em>*</em></label>
                    <select
                      className="select"
                      value={formData.studentId}
                      onChange={e => setFormData({ ...formData, studentId: e.target.value })}
                      required
                      disabled={studentsLoading}
                    >
                      <option value="">{studentsLoading ? 'Loading students…' : 'Select a student'}</option>
                      {students.filter(student =>
                        String(student.status || 'Active').toLowerCase() === 'active'
                        || (editingUser && student.studentId === formData.studentId)
                      ).map(student => (
                        <option key={student.studentId} value={student.studentId}>
                          {student.studentId} — {student.name}{student.status && student.status !== 'Active' ? ` (${student.status})` : ''}
                        </option>
                      ))}
                    </select>
                    <small className="muted">The account can view only the selected student’s linked records.</small>
                    {!studentsLoading && students.every(student => String(student.status || 'Active').toLowerCase() !== 'active') && (
                      <small className="muted">No active student records are available to link.</small>
                    )}
                  </div>
                )}
                {!['admin', 'student'].includes(formData.role) && (
                  <div className="fld full" style={{ marginTop: '0.25rem' }}>
                    <label style={{ display: 'block', fontWeight: 600, marginBottom: '6px' }}>
                      Sidebar Navigation Access
                    </label>
                    <div style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                      gap: '8px',
                      background: '#f8fafc',
                      padding: '12px',
                      borderRadius: '8px',
                      border: '1px solid #e2e8f0'
                    }}>
                      {AVAILABLE_MENUS.map(m => {
                        const isChecked = formData.menuPermissions?.includes(m.id);
                        return (
                          <label 
                            key={m.id} 
                            style={{ 
                              display: 'flex', 
                              alignItems: 'center', 
                              gap: '8px', 
                              cursor: 'pointer', 
                              fontSize: '0.85rem',
                              fontWeight: isChecked ? 600 : 400
                            }}
                          >
                            <input 
                              type="checkbox" 
                              checked={isChecked} 
                              onChange={() => toggleMenuPermission(m.id)} 
                            />
                            <span>{m.label}</span>
                          </label>
                        );
                      })}
                    </div>
                    <small className="muted" style={{ display: 'block', marginTop: '4px' }}>
                      Checked menus are explicitly accessible to this user regardless of role defaults.
                    </small>
                  </div>
                )}
                <div className="fld full">
                  <label>Password {editingUser ? <small>(Leave blank to keep current; minimum 8 characters if changed)</small> : <em>*</em>}</label>
                  <input 
                    className="input" 
                    type="password"
                    value={formData.password} 
                    onChange={e => setFormData({...formData, password: e.target.value})}
                    required={!editingUser}
                  />
                </div>
                <div className="fld full">
                  <label>Profile Photo</label>
                  <input 
                    className="input" 
                    type="file"
                    accept="image/*"
                    onChange={e => {
                      const file = e.target.files[0];
                      if (file) {
                        const reader = new FileReader();
                        reader.onload = (ev) => {
                          const img = new Image();
                          img.onload = () => {
                            const canvas = document.createElement('canvas');
                            const MAX_WIDTH = 200;
                            const MAX_HEIGHT = 200;
                            let width = img.width;
                            let height = img.height;
                            
                            if (width > height) {
                              if (width > MAX_WIDTH) {
                                height *= MAX_WIDTH / width;
                                width = MAX_WIDTH;
                              }
                            } else {
                              if (height > MAX_HEIGHT) {
                                width *= MAX_HEIGHT / height;
                                height = MAX_HEIGHT;
                              }
                            }
                            canvas.width = width;
                            canvas.height = height;
                            const ctx = canvas.getContext('2d');
                            ctx.drawImage(img, 0, 0, width, height);
                            setFormData({...formData, profilePhotoUrl: canvas.toDataURL('image/jpeg', 0.85)});
                          };
                          img.src = ev.target.result;
                        };
                        reader.readAsDataURL(file);
                      }
                    }} 
                  />
                  {formData.profilePhotoUrl && (
                    <div style={{ marginTop: '12px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <img src={formData.profilePhotoUrl} style={{ width: '42px', height: '42px', borderRadius: '50%', objectFit: 'cover' }} alt="Profile Preview" />
                      <button type="button" className="btn sm danger" onClick={() => setFormData({...formData, profilePhotoUrl: ''})}>Remove Photo</button>
                    </div>
                  )}
                </div>
              </form>
            </div>
            <div className="form-actions" style={{ flexShrink: 0 }}>
              <button type="button" className="btn" onClick={handleCloseModal}>Cancel</button>
              <button className="btn primary" type="submit" form="user-form">
                {editingUser ? 'Update User' : 'Create User'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmDialog.isOpen}
        title={confirmDialog.title}
        message={confirmDialog.message}
        danger={true}
        confirmText="Delete"
        onConfirm={confirmDialog.onConfirm}
        onCancel={() => setConfirmDialog(prev => ({ ...prev, isOpen: false }))}
      />
      
      <ToastContainer toasts={toasts} />
    </section>
  );
}
