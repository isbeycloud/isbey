import type { Expense, ExpenseAssignmentOption } from '../../../types';

export type ExpenseAssignmentChoices = { employees: ExpenseAssignmentOption[]; projects: ExpenseAssignmentOption[] };

export function ExpenseAssignmentFields({ choices, employeeId, projectId, onEmployee, onProject, expense, required }: {
  choices: ExpenseAssignmentChoices;
  employeeId: string;
  projectId: string;
  onEmployee: (id: string) => void;
  onProject: (id: string) => void;
  expense?: Expense;
  required?: 'employee' | 'project';
}) {
  const employees = choices.employees.filter(row => row.active !== false || row.id === expense?.employeeId);
  const projects = choices.projects.filter(row => row.active !== false || row.id === expense?.costCenterId);
  return <div className="form-grid-2">
    <label>Çalışan
      <select className="form-select" value={employeeId} onChange={event => onEmployee(event.target.value)} required={required === 'employee'}>
        <option value="">Çalışan seçin</option>
        {expense?.employeeId && !employees.some(row => row.id === expense.employeeId) && <option value={expense.employeeId}>{expense.employeeName || 'Mevcut çalışan'}</option>}
        {employees.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
    </label>
    <label>Proje
      <select className="form-select" value={projectId} onChange={event => onProject(event.target.value)} required={required === 'project'}>
        <option value="">Proje seçin</option>
        {expense?.costCenterId && !projects.some(row => row.id === expense.costCenterId) && <option value={expense.costCenterId}>{expense.costCenterName || 'Mevcut masraf merkezi'}</option>}
        {projects.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
    </label>
  </div>;
}
