import { jsPDF } from 'jspdf';

export interface FeeReceiptPdfInput {
  instituteName: string;
  instituteAddress: string;
  institutePhone: string;
  receiptNo: string;
  studentName: string;
  rollNo: string;
  batchName: string;
  title: string;
  amount: number;
  paymentMethod: string;
  utr: string;
  verifiedAt: string;
  verifiedBy: string;
}

export function downloadFeeReceiptPdf(data: FeeReceiptPdfInput): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const left = 48;
  let y = 56;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(17, 24, 39);
  doc.text(data.instituteName || 'Laasya Innovations', left, y);

  y += 18;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(75, 85, 99);
  doc.text(data.instituteAddress, left, y);
  y += 14;
  doc.text(`Phone: ${data.institutePhone}`, left, y);

  y += 24;
  doc.setDrawColor(229, 231, 235);
  doc.line(left, y, 547, y);

  y += 28;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(17, 24, 39);
  doc.text('OFFICIAL FEE RECEIPT', left, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Receipt No: ${data.receiptNo}`, 380, y);

  y += 28;
  const rows: Array<[string, string]> = [
    ['Student Name', data.studentName],
    ['Roll Number', data.rollNo],
    ['Batch', data.batchName],
    ['Fee Description', data.title],
    ['Amount Paid', `Rs. ${Number(data.amount).toLocaleString('en-IN')}`],
    ['Payment Method', data.paymentMethod || 'UPI'],
    ['UTR / Reference', data.utr || '-'],
    ['Verification Status', 'Received & Verified'],
    ['Verified By', data.verifiedBy || 'Director'],
    ['Verified On', data.verifiedAt ? new Date(data.verifiedAt).toLocaleString('en-IN') : '-'],
  ];

  for (const [label, value] of rows) {
    doc.setFillColor(248, 249, 250);
    doc.rect(left, y - 14, 499, 24, 'F');
    doc.setDrawColor(229, 231, 235);
    doc.rect(left, y - 14, 499, 24, 'S');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(55, 65, 81);
    doc.text(label, left + 10, y + 2);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(17, 24, 39);
    doc.text(String(value), left + 180, y + 2);
    y += 24;
  }

  y += 32;
  doc.setFontSize(9);
  doc.setTextColor(107, 114, 128);
  doc.text(
    'This is a computer-generated receipt issued by Laasya Innovations Coaching Management Portal.',
    left,
    y
  );

  doc.save(`${data.receiptNo || 'Fee-Receipt'}.pdf`);
}

export interface ProgressReportPdfInput {
  month: string;
  institute: {
    name: string;
    address: string;
    phone: string;
  };
  student: {
    name: string;
    rollNo: string;
    parentName: string;
    batches: Array<{ name: string; courses: string[] }>;
  };
  attendance: {
    totalSessions: number;
    present: number;
    late: number;
    absent: number;
    percentage: number;
  };
  academics: {
    averagePercentage: number;
    overallGrade: string;
    tests: Array<{
      title: string;
      subject: string;
      testDate: string;
      marks: number | null;
      maxMarks: number;
      percentage: number;
      grade: string;
      rank: number | null;
      totalParticipants: number;
    }>;
  };
  teacherRemark: string;
}

export function downloadProgressReportPdf(report: ProgressReportPdfInput): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const left = 48;
  let y = 54;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(17, 24, 39);
  doc.text(report.institute.name || 'Laasya Innovations', left, y);

  y += 16;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(75, 85, 99);
  doc.text(`${report.institute.address} | Phone: ${report.institute.phone}`, left, y);

  y += 20;
  doc.setDrawColor(229, 231, 235);
  doc.line(left, y, 547, y);

  y += 26;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(17, 24, 39);
  doc.text(`MONTHLY PROGRESS REPORT (${report.month})`, left, y);

  y += 24;
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text('Student:', left, y);
  doc.setFont('helvetica', 'normal');
  doc.text(`${report.student.name} (${report.student.rollNo})`, left + 75, y);

  doc.setFont('helvetica', 'bold');
  doc.text('Guardian:', 330, y);
  doc.setFont('helvetica', 'normal');
  doc.text(report.student.parentName, 395, y);

  y += 18;
  doc.setFont('helvetica', 'bold');
  doc.text('Batches:', left, y);
  doc.setFont('helvetica', 'normal');
  doc.text(report.student.batches.map((b) => b.name).join(', ') || '-', left + 75, y, { maxWidth: 420 });

  y += 32;
  // Summary Metrics Box
  doc.setFillColor(248, 249, 250);
  doc.rect(left, y, 499, 54, 'F');
  doc.setDrawColor(229, 231, 235);
  doc.rect(left, y, 499, 54, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(75, 85, 99);
  doc.text('ATTENDANCE', left + 16, y + 18);
  doc.text('AVERAGE SCORE', left + 185, y + 18);
  doc.text('OVERALL GRADE', left + 355, y + 18);

  doc.setFontSize(14);
  doc.setTextColor(17, 24, 39);
  doc.text(`${report.attendance.percentage}% (${report.attendance.present + report.attendance.late}/${report.attendance.totalSessions})`, left + 16, y + 39);
  doc.text(`${report.academics.averagePercentage}%`, left + 185, y + 39);
  doc.text(report.academics.overallGrade, left + 355, y + 39);

  y += 80;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Published Test Results', left, y);

  y += 14;
  doc.setFillColor(243, 244, 246);
  doc.rect(left, y, 499, 22, 'F');
  doc.setFontSize(9);
  doc.setTextColor(55, 65, 81);
  doc.text('Test', left + 8, y + 15);
  doc.text('Subject', left + 195, y + 15);
  doc.text('Score', left + 285, y + 15);
  doc.text('Rank', left + 365, y + 15);
  doc.text('Grade', left + 435, y + 15);
  y += 22;

  for (const t of report.academics.tests) {
    if (y > 720) {
      doc.addPage();
      y = 56;
    }
    doc.setDrawColor(229, 231, 235);
    doc.rect(left, y, 499, 22, 'S');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(17, 24, 39);
    doc.text(t.title.slice(0, 32), left + 8, y + 15);
    doc.text(t.subject, left + 195, y + 15);
    doc.text(`${t.marks ?? '-'}/${t.maxMarks} (${t.percentage}%)`, left + 285, y + 15);
    doc.text(t.rank ? `${t.rank}/${t.totalParticipants}` : '-', left + 365, y + 15);
    doc.text(t.grade, left + 435, y + 15);
    y += 22;
  }

  y += 26;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(17, 24, 39);
  doc.text('Teacher Remarks', left, y);

  y += 14;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(55, 65, 81);
  const lines = doc.splitTextToSize(report.teacherRemark || '-', 499);
  doc.text(lines, left, y);

  doc.save(`Progress-Report-${report.student.rollNo}-${report.month}.pdf`);
}
