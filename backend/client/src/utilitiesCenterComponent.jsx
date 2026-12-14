import React, { useContext, useEffect, useMemo, useState } from 'react';
import { SelectedEmployeesContext } from './selectedEmployeesContext';
import axios from 'axios';
import {
    Alert,
    Autocomplete,
    Box,
    Button,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    List,
    ListItem,
    ListItemText,
    MenuItem,
    TextField,
    Typography,
} from '@mui/material';
import DatePicker from 'react-datepicker';
import 'react-datepicker/dist/react-datepicker.css';
import { cleanFilterLabel, normalizeFilterValue } from './employeeFilterUtils';
import './App.css';

const emptyEmployee = () => ({
    firstName: '', lastName: '', email: '', phone: '',
    hireDate: new Date().toISOString().split('T')[0],
    homeDepartment: '', jobTitle: '', location: '', supervisorFirstName: '', supervisorLastName: '',
    eeoc: '', workCategory: '', payCategory: '', payRateType: '', payRate: '',
    isRehire: '', previousHireDate: '', previousTerminationDate: '',
});

const referenceFields = [
    { form: 'homeDepartment', database: 'Home Department', label: 'Home Department' },
    { form: 'jobTitle', database: 'Job Title', label: 'Job Title' },
    { form: 'location', database: 'Location', label: 'Location' },
    { form: 'eeoc', database: 'EEOC Establishment', label: 'EEOC' },
    { form: 'workCategory', database: 'Worker Category', label: 'Employment Category' },
    { form: 'payCategory', database: 'Pay Category', label: 'Pay Category' },
];

const requiredFields = [
    ['firstName', 'First Name'], ['lastName', 'Last Name'], ['email', 'Email'], ['phone', 'Phone'],
    ['hireDate', 'Hire Date'], ['homeDepartment', 'Home Department'], ['jobTitle', 'Job Title'],
    ['location', 'Location'], ['supervisorFirstName', 'Supervisor First Name'],
    ['supervisorLastName', 'Supervisor Last Name'], ['eeoc', 'EEOC'],
    ['workCategory', 'Employment Category'], ['payCategory', 'Pay Category'],
    ['payRateType', 'Pay Rate Basis'], ['payRate', 'Pay Rate'],
];

const OTHER_OPTION = '__other__';
const positionDispositionOptions = [
    ['same_position_replacement', 'Same-position replacement confirmed'],
    ['interim_coverage', 'Interim management coverage'],
    ['recruiting_open', 'Recruiting/open position'],
    ['responsibilities_redistributed', 'Responsibilities redistributed'],
    ['position_eliminated', 'Position eliminated'],
];

const canonicalMap = (values) => {
    const result = new Map();
    values.map(cleanFilterLabel).filter(Boolean).forEach(value => {
        const key = normalizeFilterValue(value);
        const current = result.get(key);
        if (!current || (current === current.toUpperCase() && value !== value.toUpperCase())) result.set(key, value);
    });
    return result;
};

const UtilitiesCenterComponent = () => {
    useContext(SelectedEmployeesContext);
    const [executionStatus, setExecutionStatus] = useState('Status:');
    const [openAddModal, setOpenAddModal] = useState(false);
    const [openDeleteModal, setOpenDeleteModal] = useState(false);
    const [openNewValueConfirmation, setOpenNewValueConfirmation] = useState(false);
    const [formerEmployeeWarning, setFormerEmployeeWarning] = useState(null);
    const [deleteEmployee, setDeleteEmployee] = useState({
        firstName: '', lastName: '', terminationDate: '', terminationType: '',
        newManagerFirstName: '', newManagerLastName: '',
        positionDisposition: '', positionReplacementEmployeeId: '', positionReplacementDate: '',
    });
    const [deleteAttempted, setDeleteAttempted] = useState(false);
    const [isTerminating, setIsTerminating] = useState(false);
    const [newEmployee, setNewEmployee] = useState(emptyEmployee);
    const [referenceEmployees, setReferenceEmployees] = useState([]);
    const [referenceError, setReferenceError] = useState('');
    const [attemptedSubmit, setAttemptedSubmit] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [addOtherFields, setAddOtherFields] = useState({});

    useEffect(() => {
        if (!openAddModal && !openDeleteModal) return;
        let active = true;
        axios.get('/employees').then(response => {
            if (active) setReferenceEmployees(response.data || []);
        }).catch(() => {
            if (active) setReferenceError('Existing employee values could not be loaded. Please close and try again.');
        });
        return () => { active = false; };
    }, [openAddModal, openDeleteModal]);

    const referenceMaps = useMemo(() => Object.fromEntries(referenceFields.map(field => [
        field.form,
        canonicalMap(referenceEmployees.map(employee => employee[field.database])),
    ])), [referenceEmployees]);

    const activeSupervisorOptions = useMemo(() => referenceEmployees.filter(employee => {
        const status = cleanFilterLabel(employee['Position Status']).toLowerCase();
        return !employee['Termination Date'] && !['terminated', 'inactive'].includes(status);
    }).sort((a, b) => `${a['Last Name']} ${a['First Name']}`.localeCompare(`${b['Last Name']} ${b['First Name']}`)), [referenceEmployees]);

    const supervisorMap = useMemo(() => {
        const map = new Map();
        activeSupervisorOptions.forEach(employee => {
            const cleanFirst = cleanFilterLabel(employee['First Name']);
            const cleanLast = cleanFilterLabel(employee['Last Name']);
            if (cleanFirst && cleanLast) map.set(`${normalizeFilterValue(cleanFirst)}|${normalizeFilterValue(cleanLast)}`, [cleanFirst, cleanLast]);
        });
        return map;
    }, [activeSupervisorOptions]);

    const newReferenceValues = useMemo(() => {
        const entries = referenceFields.flatMap(field => {
            const value = cleanFilterLabel(newEmployee[field.form]);
            return value && !referenceMaps[field.form]?.has(normalizeFilterValue(value))
                ? [{ field: field.form, label: field.label, value }]
                : [];
        });
        return entries;
    }, [newEmployee, referenceMaps]);
    const missingFields = requiredFields.filter(([field]) => !cleanFilterLabel(newEmployee[field]));
    const missingRehireFields = !newEmployee.isRehire
        || (newEmployee.isRehire === 'yes' && (!newEmployee.previousHireDate || !newEmployee.previousTerminationDate));
    const invalidRehireDates = newEmployee.isRehire === 'yes' && Boolean(
        (newEmployee.previousHireDate && newEmployee.previousTerminationDate && newEmployee.previousTerminationDate < newEmployee.previousHireDate)
        || (newEmployee.previousTerminationDate && newEmployee.hireDate && newEmployee.previousTerminationDate > newEmployee.hireDate)
    );
    const newFieldNames = new Set(newReferenceValues.map(entry => entry.field));
    const selectedTerminationEmployee = useMemo(() => referenceEmployees.find(employee =>
        employee['First Name'] === deleteEmployee.firstName && employee['Last Name'] === deleteEmployee.lastName
    ) || null, [referenceEmployees, deleteEmployee.firstName, deleteEmployee.lastName]);
    const directReports = useMemo(() => {
        if (!selectedTerminationEmployee) return [];
        return referenceEmployees.filter(employee =>
            employee._id !== selectedTerminationEmployee._id
            && employee['Supervisor First Name'] === selectedTerminationEmployee['First Name']
            && employee['Supervisor Last Name'] === selectedTerminationEmployee['Last Name']
        );
    }, [referenceEmployees, selectedTerminationEmployee]);
    const selectedNewManager = useMemo(() => referenceEmployees.find(employee =>
        employee['First Name'] === deleteEmployee.newManagerFirstName
        && employee['Last Name'] === deleteEmployee.newManagerLastName
    ) || null, [referenceEmployees, deleteEmployee.newManagerFirstName, deleteEmployee.newManagerLastName]);
    const selectedPositionReplacement = useMemo(() => referenceEmployees.find(employee =>
        String(employee._id) === deleteEmployee.positionReplacementEmployeeId
    ) || null, [referenceEmployees, deleteEmployee.positionReplacementEmployeeId]);
    const employeeLabel = employee => employee
        ? `${employee['Last Name']}, ${employee['First Name']}${employee['Job Title'] ? ` — ${employee['Job Title']}` : ''}`
        : '';

    const handleAddEmployeeChange = (field, value) => {
        const dateFields = ['hireDate', 'previousHireDate', 'previousTerminationDate'];
        const nextValue = dateFields.includes(field) && value ? value.toISOString().split('T')[0] : value;
        setNewEmployee(previous => ({
            ...previous,
            [field]: nextValue,
            ...(field === 'payCategory' && /hourly/i.test(String(value)) ? { payRateType: 'Hourly Rate' } : {}),
            ...(field === 'payCategory' && /salary/i.test(String(value)) ? { payRateType: 'Annual Salary' } : {}),
            ...(field === 'isRehire' && value === 'no' ? { previousHireDate: '', previousTerminationDate: '' } : {}),
        }));
    };

    const selectReferenceValue = (field, value) => {
        if (value === OTHER_OPTION) {
            setAddOtherFields(current => ({ ...current, [field.form]: true }));
            handleAddEmployeeChange(field.form, '');
            return;
        }
        setAddOtherFields(current => ({ ...current, [field.form]: false }));
        handleAddEmployeeChange(field.form, value);
    };

    const renderReferenceField = field => {
        const options = [...(referenceMaps[field.form]?.values() || [])].sort((a, b) => a.localeCompare(b));
        const isOther = addOtherFields[field.form] === true;
        const missing = attemptedSubmit && !cleanFilterLabel(newEmployee[field.form]);
        return <React.Fragment key={field.form}>
            <TextField select margin="dense" fullWidth required label={field.label} value={isOther ? OTHER_OPTION : newEmployee[field.form]} onChange={event => selectReferenceValue(field, event.target.value)} error={missing} helperText={missing ? `${field.label} is required.` : 'Select an existing value or choose Other to add a new option.'}>
                {options.map(option => <MenuItem key={option} value={option}>{option}</MenuItem>)}
                <MenuItem value={OTHER_OPTION}>Other — Add New Option</MenuItem>
            </TextField>
            {isOther ? <TextField autoFocus {...fieldProps(field.form, `New ${field.label}`)} /> : null}
        </React.Fragment>;
    };

    const fieldProps = (field, label, type = 'text') => ({
        margin: 'dense', name: field, label, type, fullWidth: true, variant: 'outlined', required: true,
        value: newEmployee[field],
        error: (attemptedSubmit && !cleanFilterLabel(newEmployee[field])) || newFieldNames.has(field),
        helperText: newFieldNames.has(field)
            ? `New information: “${cleanFilterLabel(newEmployee[field])}” is not currently used in the database.`
            : attemptedSubmit && !cleanFilterLabel(newEmployee[field]) ? `${label} is required.` : '',
        FormHelperTextProps: newFieldNames.has(field) ? { sx: { color: '#d32f2f', fontWeight: 700 } } : undefined,
        onChange: event => handleAddEmployeeChange(field, event.target.value),
    });

    const canonicalEmployeePayload = () => {
        const payload = { ...newEmployee };
        referenceFields.forEach(field => {
            const value = cleanFilterLabel(payload[field.form]);
            payload[field.form] = referenceMaps[field.form]?.get(normalizeFilterValue(value)) || value;
        });
        const supervisor = supervisorMap.get(`${normalizeFilterValue(payload.supervisorFirstName)}|${normalizeFilterValue(payload.supervisorLastName)}`);
        if (supervisor) [payload.supervisorFirstName, payload.supervisorLastName] = supervisor;
        payload.firstName = cleanFilterLabel(payload.firstName);
        payload.lastName = cleanFilterLabel(payload.lastName);
        payload.email = cleanFilterLabel(payload.email);
        payload.phone = cleanFilterLabel(payload.phone);
        return payload;
    };

    const requestAddEmployee = () => {
        setAttemptedSubmit(true);
        if (missingFields.length || missingRehireFields || invalidRehireDates || referenceError) return;
        if (newReferenceValues.length) setOpenNewValueConfirmation(true);
        else handleAddEmployeeSubmit(false);
    };

    const handleAddEmployeeSubmit = async (approveNewValues = false, duplicateDecision = '') => {
        setIsSaving(true);
        try {
            const payload = { ...canonicalEmployeePayload(), approvedNewValues: newReferenceValues.length > 0 && approveNewValues === true, duplicateDecision };
            await axios.post('/call-function-add-employee', payload);
            setExecutionStatus(`Employee ${payload.firstName} ${payload.lastName} added successfully.`);
            setOpenNewValueConfirmation(false);
            setOpenAddModal(false);
            setNewEmployee(emptyEmployee());
            setAddOtherFields({});
            setAttemptedSubmit(false);
        } catch (error) {
            const errorMessage = error.response?.data || 'An unexpected error occurred';
            if (String(errorMessage).startsWith('Possible former employee match:')) {
                setFormerEmployeeWarning({ message: String(errorMessage), approveNewValues });
                return;
            }
            setExecutionStatus(`Failed to add employee ${newEmployee.firstName} ${newEmployee.lastName}: ${errorMessage}`);
            setOpenNewValueConfirmation(false);
        } finally {
            setIsSaving(false);
        }
    };

    const handleDeleteEmployeeChange = event => {
        const { name, value } = event.target;
        setDeleteEmployee(previous => ({ ...previous, [name]: value }));
    };

    const handleDeleteEmployeeSubmit = async () => {
        setDeleteAttempted(true);
        if (!cleanFilterLabel(deleteEmployee.firstName) || !cleanFilterLabel(deleteEmployee.lastName) || !deleteEmployee.terminationDate || !deleteEmployee.terminationType) return;
        if (directReports.length > 0 && !selectedNewManager) return;
        if (directReports.length > 0 && !deleteEmployee.positionDisposition) return;
        if (directReports.length > 0 && deleteEmployee.positionDisposition === 'same_position_replacement'
            && (!selectedPositionReplacement || !deleteEmployee.positionReplacementDate)) return;
        const reassignment = directReports.length > 0
            ? ` ${directReports.length} direct report(s) will be reassigned to ${selectedNewManager['First Name']} ${selectedNewManager['Last Name']}.`
            : '';
        if (!window.confirm(`Terminate ${deleteEmployee.firstName} ${deleteEmployee.lastName} effective ${deleteEmployee.terminationDate} as ${deleteEmployee.terminationType}?${reassignment} The employee will move to the Termination Platform and the entered date and termination type will be used for termination tasks and reports.`)) return;
        setIsTerminating(true);
        try {
            const response = await axios.post('/call-function-delete-employee', deleteEmployee);
            const reassigned = response.data?.reassignedDirectReports || 0;
            setExecutionStatus(`Employee ${deleteEmployee.firstName} ${deleteEmployee.lastName} terminated effective ${deleteEmployee.terminationDate} (${deleteEmployee.terminationType}).${reassigned ? ` ${reassigned} direct report(s) were moved to the new manager.` : ''}`);
            setOpenDeleteModal(false);
            setDeleteEmployee({ firstName: '', lastName: '', terminationDate: '', terminationType: '', newManagerFirstName: '', newManagerLastName: '', positionDisposition: '', positionReplacementEmployeeId: '', positionReplacementDate: '' });
            setDeleteAttempted(false);
        } catch (error) {
            setExecutionStatus(`Failed to terminate employee ${deleteEmployee.firstName} ${deleteEmployee.lastName}: ${error.response?.data || 'An unexpected error occurred'}`);
        } finally {
            setIsTerminating(false);
        }
    };

    return (
        <div>
            <h3>Execution Status</h3>
            <p>{executionStatus}</p>
            <Button variant="outlined" onClick={() => { setReferenceError(''); setOpenAddModal(true); }}>Add New Employee</Button>
            <Button variant="outlined" color="secondary" onClick={() => setOpenDeleteModal(true)}>Terminate Employee</Button>

            <Dialog open={openAddModal} onClose={() => setOpenAddModal(false)} fullWidth maxWidth="sm">
                <DialogTitle>Add New Employee</DialogTitle>
                <DialogContent>
                    <Alert severity="info" sx={{ mb: 1 }}>All fields are required. Existing values are matched without regard to capitalization, extra spaces, or slash formatting.</Alert>
                    {referenceError ? <Alert severity="error" sx={{ mb: 1 }}>{referenceError}</Alert> : null}
                    <TextField autoFocus {...fieldProps('firstName', 'First Name')} />
                    <TextField {...fieldProps('lastName', 'Last Name')} />
                    <TextField {...fieldProps('email', 'Email', 'email')} />
                    <TextField {...fieldProps('phone', 'Phone', 'tel')} />
                    <Typography variant="subtitle1" sx={{ mt: 2 }}>Hire Date *</Typography>
                    <DatePicker selected={newEmployee.hireDate ? new Date(`${newEmployee.hireDate}T00:00:00`) : null} onChange={date => handleAddEmployeeChange('hireDate', date)} dateFormat="yyyy-MM-dd" wrapperClassName="datePicker" />
                    {attemptedSubmit && !newEmployee.hireDate ? <Typography color="error" variant="caption">Hire Date is required.</Typography> : null}
                    <TextField select margin="dense" fullWidth required label="Is this employee a rehire?" value={newEmployee.isRehire} onChange={event => handleAddEmployeeChange('isRehire', event.target.value)} error={attemptedSubmit && !newEmployee.isRehire} helperText={attemptedSubmit && !newEmployee.isRehire ? 'Select Yes or No.' : 'Rehire dates are retained for Annual Safety PTO eligibility.'}>
                        <MenuItem value="no">No</MenuItem>
                        <MenuItem value="yes">Yes</MenuItem>
                    </TextField>
                    {newEmployee.isRehire === 'yes' ? <>
                        <Typography variant="subtitle1" sx={{ mt: 2 }}>Previous Hire Date *</Typography>
                        <DatePicker selected={newEmployee.previousHireDate ? new Date(`${newEmployee.previousHireDate}T00:00:00`) : null} onChange={date => handleAddEmployeeChange('previousHireDate', date)} dateFormat="yyyy-MM-dd" wrapperClassName="datePicker" />
                        {attemptedSubmit && !newEmployee.previousHireDate ? <Typography color="error" variant="caption" display="block">Previous Hire Date is required.</Typography> : null}
                        <Typography variant="subtitle1" sx={{ mt: 2 }}>Previous Termination Date *</Typography>
                        <DatePicker selected={newEmployee.previousTerminationDate ? new Date(`${newEmployee.previousTerminationDate}T00:00:00`) : null} onChange={date => handleAddEmployeeChange('previousTerminationDate', date)} dateFormat="yyyy-MM-dd" wrapperClassName="datePicker" />
                        {attemptedSubmit && !newEmployee.previousTerminationDate ? <Typography color="error" variant="caption" display="block">Previous Termination Date is required.</Typography> : null}
                        {invalidRehireDates ? <Alert severity="error" sx={{ mt: 1 }}>Previous employment dates must be in order and the Previous Termination Date cannot be after the current Hire Date.</Alert> : null}
                    </> : null}
                    {referenceFields.filter(field => ['homeDepartment', 'jobTitle', 'location'].includes(field.form)).map(renderReferenceField)}
                    <Autocomplete
                        options={activeSupervisorOptions}
                        getOptionLabel={employeeLabel}
                        value={activeSupervisorOptions.find(employee => employee['First Name'] === newEmployee.supervisorFirstName && employee['Last Name'] === newEmployee.supervisorLastName) || null}
                        onChange={(_event, employee) => setNewEmployee(previous => ({ ...previous, supervisorFirstName: employee?.['First Name'] || '', supervisorLastName: employee?.['Last Name'] || '' }))}
                        renderInput={params => <TextField {...params} margin="dense" required label="Supervisor" error={attemptedSubmit && (!newEmployee.supervisorFirstName || !newEmployee.supervisorLastName)} helperText={attemptedSubmit && (!newEmployee.supervisorFirstName || !newEmployee.supervisorLastName) ? 'Select an active or leave-status employee.' : 'Only current Active or Leave employees can be selected.'} />}
                    />
                    {referenceFields.filter(field => ['eeoc', 'workCategory', 'payCategory'].includes(field.form)).map(renderReferenceField)}
                    <TextField select margin="dense" fullWidth required label="Pay Rate Basis" value={newEmployee.payRateType} onChange={event => handleAddEmployeeChange('payRateType', event.target.value)} error={attemptedSubmit && !newEmployee.payRateType} helperText="Hourly employees use an hourly rate; salary employees use annual salary.">
                        <MenuItem value="Hourly Rate">Hourly Rate</MenuItem>
                        <MenuItem value="Annual Salary">Annual Salary</MenuItem>
                    </TextField>
                    <TextField {...fieldProps('payRate', newEmployee.payRateType === 'Annual Salary' ? 'Annual Salary Amount' : newEmployee.payRateType === 'Hourly Rate' ? 'Hourly Rate' : 'Pay Rate')} type="number" slotProps={{ htmlInput: { min: '0.01', step: '0.01' } }} helperText={attemptedSubmit && !newEmployee.payRate ? 'Pay Rate is required.' : 'Stored securely for HR, Compensation Analysis, and Executive Intelligence. It will not appear on Company App Console.'} />
                    {newReferenceValues.length ? (
                        <Alert severity="error" sx={{ mt: 2 }}>
                            <Typography fontWeight={700}>New database information detected:</Typography>
                            {newReferenceValues.map(entry => <div key={`${entry.field}:${entry.value}`}>{entry.label}: {entry.value}</div>)}
                            <Typography sx={{ mt: 1 }}>You may proceed. The next step will ask you to review and confirm these new values before the employee is added.</Typography>
                        </Alert>
                    ) : null}
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setOpenAddModal(false)}>Cancel</Button>
                    <Button onClick={requestAddEmployee} disabled={isSaving || Boolean(referenceError)}>Review and Submit</Button>
                </DialogActions>
            </Dialog>

            <Dialog open={openNewValueConfirmation} onClose={() => setOpenNewValueConfirmation(false)} fullWidth maxWidth="sm">
                <DialogTitle>Final Confirmation: New Information</DialogTitle>
                <DialogContent>
                    <Alert severity="error">The following values do not currently exist in the employee database. Confirm that they are intentionally new and correctly spelled.</Alert>
                    <List>{newReferenceValues.map(entry => <ListItem key={`${entry.field}:${entry.value}`}><ListItemText primary={entry.label} secondary={entry.value} /></ListItem>)}</List>
                </DialogContent>
                <DialogActions>
                    <Button onClick={() => setOpenNewValueConfirmation(false)}>Go Back</Button>
                    <Button color="error" variant="contained" onClick={() => handleAddEmployeeSubmit(true)} disabled={isSaving}>{isSaving ? 'Adding…' : 'Confirm and Add Employee'}</Button>
                </DialogActions>
            </Dialog>

            <Dialog open={Boolean(formerEmployeeWarning)} onClose={() => setFormerEmployeeWarning(null)} fullWidth maxWidth="sm">
                <DialogTitle>Possible Former Employee Match</DialogTitle>
                <DialogContent>
                    <Alert severity="warning">{formerEmployeeWarning?.message}</Alert>
                    <Typography sx={{ mt: 2 }}>Choose how this person should be added:</Typography>
                    <List>
                        <ListItem><ListItemText primary="Reactivate Former Employee" secondary="Use the former employee record, archive the prior onboarding cycle, and begin a new Draft onboarding cycle." /></ListItem>
                        <ListItem><ListItemText primary="Add as New Employee" secondary="Create a completely new employee ID and a new Draft onboarding record. No former employee history will be inherited." /></ListItem>
                    </List>
                </DialogContent>
                <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
                    <Button onClick={() => setFormerEmployeeWarning(null)} disabled={isSaving}>Cancel</Button>
                    <Button color="secondary" variant="outlined" onClick={() => { const approved = formerEmployeeWarning?.approveNewValues; setFormerEmployeeWarning(null); handleAddEmployeeSubmit(approved, 'new'); }} disabled={isSaving}>Add as New Employee</Button>
                    <Button color="warning" variant="contained" onClick={() => { const approved = formerEmployeeWarning?.approveNewValues; setFormerEmployeeWarning(null); handleAddEmployeeSubmit(approved, 'reactivate'); }} disabled={isSaving}>Reactivate Former Employee</Button>
                </DialogActions>
            </Dialog>

            <Dialog open={openDeleteModal} onClose={() => !isTerminating && setOpenDeleteModal(false)} fullWidth maxWidth="sm">
                <DialogTitle>Terminate Employee</DialogTitle>
                <DialogContent>
                    <Alert severity="warning" sx={{ mb: 1 }}>Enter the employee’s actual termination date. This date will be saved in Company App and used by the HR Termination Platform, filters, calendars, and reports.</Alert>
                    <Autocomplete
                        options={referenceEmployees}
                        value={selectedTerminationEmployee}
                        getOptionLabel={employeeLabel}
                        isOptionEqualToValue={(option, value) => option._id === value._id}
                        onChange={(_, employee) => setDeleteEmployee(previous => ({
                            ...previous,
                            firstName: employee?.['First Name'] || '',
                            lastName: employee?.['Last Name'] || '',
                            terminationType: '',
                            newManagerFirstName: '',
                            newManagerLastName: '',
                            positionDisposition: '',
                            positionReplacementEmployeeId: '',
                            positionReplacementDate: '',
                        }))}
                        renderInput={params => <TextField {...params} autoFocus required margin="dense" label="Employee to Terminate" error={deleteAttempted && !selectedTerminationEmployee} helperText={deleteAttempted && !selectedTerminationEmployee ? 'Select an employee.' : ''} />}
                    />
                    <TextField required margin="dense" name="terminationDate" label="Termination Date" type="date" fullWidth value={deleteEmployee.terminationDate} onChange={handleDeleteEmployeeChange} slotProps={{ inputLabel: { shrink: true } }} error={deleteAttempted && !deleteEmployee.terminationDate} helperText={deleteAttempted && !deleteEmployee.terminationDate ? 'Termination Date is required.' : 'Use the employee’s actual last date of employment.'} />
                    <TextField select required margin="dense" name="terminationType" label="Termination Type" fullWidth value={deleteEmployee.terminationType} onChange={handleDeleteEmployeeChange} error={deleteAttempted && !deleteEmployee.terminationType} helperText={deleteAttempted && !deleteEmployee.terminationType ? 'Select a termination type.' : 'Deceased and Retired employees move to the Termination Platform but are excluded from turnover.'}>
                        <MenuItem value="Voluntary">Voluntary</MenuItem>
                        <MenuItem value="Involuntary">Involuntary</MenuItem>
                        <MenuItem value="Deceased">Deceased</MenuItem>
                        <MenuItem value="Retired">Retired</MenuItem>
                    </TextField>
                    {selectedTerminationEmployee && directReports.length === 0 ? <Alert severity="info" sx={{ mt: 2 }}>This employee has no active direct reports in Company App.</Alert> : null}
                    {directReports.length > 0 ? <Box sx={{ mt: 2 }}>
                        <Alert severity="warning" sx={{ mb: 1 }}>This employee manages {directReports.length} active employee(s). A new manager is required before termination.</Alert>
                        <Typography variant="body2" sx={{ mb: 1 }}>Direct reports: {directReports.map(employee => `${employee['First Name']} ${employee['Last Name']}`).join(', ')}</Typography>
                        <Autocomplete
                            options={referenceEmployees.filter(employee => employee._id !== selectedTerminationEmployee?._id)}
                            value={selectedNewManager}
                            getOptionLabel={employeeLabel}
                            isOptionEqualToValue={(option, value) => option._id === value._id}
                            onChange={(_, employee) => setDeleteEmployee(previous => ({
                                ...previous,
                                newManagerFirstName: employee?.['First Name'] || '',
                                newManagerLastName: employee?.['Last Name'] || '',
                            }))}
                            renderInput={params => <TextField {...params} required margin="dense" label="New Manager for Direct Reports" error={deleteAttempted && !selectedNewManager} helperText={deleteAttempted && !selectedNewManager ? 'Select the new manager.' : ''} />}
                        />
                        <TextField select required margin="dense" name="positionDisposition" label="Position Disposition" fullWidth value={deleteEmployee.positionDisposition} onChange={event => setDeleteEmployee(previous => ({ ...previous, positionDisposition: event.target.value, positionReplacementEmployeeId: '', positionReplacementDate: '' }))} error={deleteAttempted && !deleteEmployee.positionDisposition} helperText="What will happen to the manager’s former position? This is separate from reassignment of direct reports.">
                            {positionDispositionOptions.map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
                        </TextField>
                        {deleteEmployee.positionDisposition === 'same_position_replacement' ? <>
                            <Autocomplete
                                options={referenceEmployees.filter(employee => employee._id !== selectedTerminationEmployee?._id)}
                                value={selectedPositionReplacement}
                                getOptionLabel={employeeLabel}
                                isOptionEqualToValue={(option, value) => option._id === value._id}
                                onChange={(_, employee) => setDeleteEmployee(previous => ({ ...previous, positionReplacementEmployeeId: employee?._id || '' }))}
                                renderInput={params => <TextField {...params} required margin="dense" label="Replacement Employee" error={deleteAttempted && !selectedPositionReplacement} helperText="Select the employee formally filling the former position." />}
                            />
                            <TextField required margin="dense" name="positionReplacementDate" label="Replacement Effective Date" type="date" fullWidth value={deleteEmployee.positionReplacementDate} onChange={handleDeleteEmployeeChange} slotProps={{ inputLabel: { shrink: true } }} error={deleteAttempted && !deleteEmployee.positionReplacementDate} />
                        </> : null}
                    </Box> : null}
                </DialogContent>
                <DialogActions>
                    <Button disabled={isTerminating} onClick={() => setOpenDeleteModal(false)}>Cancel</Button>
                    <Button color="error" variant="contained" disabled={isTerminating || !deleteEmployee.terminationType || (directReports.length > 0 && (!selectedNewManager || !deleteEmployee.positionDisposition || (deleteEmployee.positionDisposition === 'same_position_replacement' && (!selectedPositionReplacement || !deleteEmployee.positionReplacementDate))))} onClick={handleDeleteEmployeeSubmit}>{isTerminating ? 'Terminating…' : 'Review and Terminate'}</Button>
                </DialogActions>
            </Dialog>
        </div>
    );
};

export default UtilitiesCenterComponent;
