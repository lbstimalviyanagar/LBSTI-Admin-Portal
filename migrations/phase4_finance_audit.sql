-- LBSTIMN Admin Portal — Phase 4 Finance Audit Queries (READ-ONLY)

-- 1. Receipt numbers & gaps inspection (per year)
SELECT YEAR(payment_date) AS yr,
       COUNT(*) AS total_rows,
       SUM(CASE WHEN receipt_number IS NOT NULL AND TRIM(receipt_number) <> '' THEN 1 ELSE 0 END) AS numbered_rows,
       MIN(receipt_number) AS min_receipt,
       MAX(receipt_number) AS max_receipt
FROM fees
GROUP BY YEAR(payment_date)
ORDER BY yr DESC;

-- 2. Duplicate receipt numbers check
SELECT receipt_number, COUNT(*) AS cnt
FROM fees
WHERE receipt_number IS NOT NULL AND TRIM(receipt_number) <> ''
GROUP BY receipt_number
HAVING COUNT(*) > 1;

-- 3. Active students with balance > 0 lacking any installment schedule (Opening balance candidates)
SELECT s.student_id, s.name, s.phone, s.balance,
       COUNT(i.id) AS existing_installments
FROM students s
LEFT JOIN student_installments i ON LOWER(TRIM(i.student_id)) = LOWER(TRIM(s.student_id))
WHERE LOWER(TRIM(COALESCE(s.status, 'active'))) = 'active'
  AND COALESCE(s.balance, 0) > 0
GROUP BY s.student_id, s.name, s.phone, s.balance
HAVING COUNT(i.id) = 0
ORDER BY s.balance DESC;

-- 4. Online Admissions payment completeness check
SELECT id, application_ref, student_name, phone, course, payment_mode, payment_amount, utr_number, payment_status, status, created_at
FROM admission_applications
ORDER BY created_at DESC
LIMIT 50;
