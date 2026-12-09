import React from 'react';
import PaymentsSection from '../components/PaymentsSection';

export default function PaymentsPage({
  fees,
  feeLoadError,
  enquiries,
  students,
  enrollments,
  loading,
  onSavePayment,
  onUpdatePayment,
  onDeletePayment,
  onRefresh,
  onToast,
  paymentPrefill,
  onClearPaymentPrefill
}) {
  return (
    <PaymentsSection
      fees={fees}
      feeLoadError={feeLoadError}
      enquiries={enquiries}
      students={students}
      enrollments={enrollments}
      loading={loading}
      onSavePayment={onSavePayment}
      onUpdatePayment={onUpdatePayment}
      onDeletePayment={onDeletePayment}
      onRefresh={onRefresh}
      onToast={onToast}
      paymentPrefill={paymentPrefill}
      onClearPaymentPrefill={onClearPaymentPrefill}
    />
  );
}
