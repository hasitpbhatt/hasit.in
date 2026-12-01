import jsPDF from 'jspdf';
export function generateCheatsheetPDF(data: any) {
  const doc = new jsPDF();
  doc.text('Cheatsheet', 10, 10);
  return doc.output('blob');
}
