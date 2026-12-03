
import React from 'react';
import StudentsSection from '../components/StudentsSection';

export default function StudentsPage({
  students,
  enrollments,
  user,
  loading,
  onRefresh,
  onToast
}) {
  return (
    <StudentsSection
      students={students}
      enrollments={enrollments}
      user={user}
      loading={loading}
      onRefresh={onRefresh}
      onToast={onToast}
    />
  );
}
