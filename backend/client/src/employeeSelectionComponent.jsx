import React, { useState, useEffect, useContext, useRef, useMemo } from 'react';
import axios from 'axios';
import { SelectedEmployeesContext } from './selectedEmployeesContext';
import {
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    Checkbox,
    Paper,
    TextField,
    Dialog,
    DialogTitle,
    DialogContent,
    DialogActions,
    Button,
    Grid,
    Autocomplete,
    Alert,
    Box,
    Chip,
    Collapse,
    Stack,
    Typography,
    FormControlLabel,
    MenuItem,
} from '@mui/material';
import FilterAltOutlinedIcon from '@mui/icons-material/FilterAltOutlined';
import SearchIcon from '@mui/icons-material/Search';
import TuneIcon from '@mui/icons-material/Tune';
import PeopleAltOutlinedIcon from '@mui/icons-material/PeopleAltOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import LockResetOutlinedIcon from '@mui/icons-material/LockResetOutlined';
import { canonicalizeEmployeeFilters, cleanFilterLabel, normalizeFilterValue } from './employeeFilterUtils';

const parseEmployeeDate = (value) => {
    if (!value) return null;
    const text = String(value).trim();
    const isoMatch = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (isoMatch) return { year: isoMatch[1], month: isoMatch[2], day: isoMatch[3] };
    const usMatch = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
    if (usMatch) return {
        year: usMatch[3].length === 2 ? `20${usMatch[3]}` : usMatch[3],
        month: usMatch[1],
        day: usMatch[2],
    };
    const parsed = new Date(text);
    if (Number.isNaN(parsed.getTime())) return null;
    return {
        year: String(parsed.getUTCFullYear()),
        month: String(parsed.getUTCMonth() + 1),
        day: String(parsed.getUTCDate()),
    };
};

const formatEmployeeDate = (value) => {
    const parsed = parseEmployeeDate(value);
    if (!parsed) return value || '';
    return `${String(parsed.month).padStart(2, '0')}/${String(parsed.day).padStart(2, '0')}/${parsed.year}`;
};

const employeeDateInputValue = (value) => {
    const parsed = parseEmployeeDate(value);
    if (!parsed) return '';
    return `${parsed.year}-${String(parsed.month).padStart(2, '0')}-${String(parsed.day).padStart(2, '0')}`;
};

const editableEmployeeFields = [
    'First Name', 'Last Name', 'Hire Date', 'Position Status', 'Home Department', 'Supervisor First Name',
    'Supervisor Last Name', 'Job Title', 'Location', 'Email', 'Phone',
    'EEOC Establishment', 'Worker Category', 'Pay Category',
];

const editReferenceFields = [
    { database: 'Home Department', label: 'Home Department' },
    { database: 'Job Title', label: 'Job Title' },
    { database: 'Location', label: 'Location' },
    { database: 'EEOC Establishment', label: 'EEOC Category' },
    { database: 'Worker Category', label: 'Employment Category' },
    { database: 'Pay Category', label: 'Pay Type' },
];

const EDIT_OTHER_OPTION = '__other__';
const effectiveDatedEmployeeFields = new Set(['Job Title', 'Location', 'Home Department', 'Supervisor First Name', 'Supervisor Last Name', 'Position Status']);
const positionDispositionOptions = [
    ['same_position_replacement', 'Same-position replacement confirmed'],
    ['interim_coverage', 'Interim management coverage'],
    ['recruiting_open', 'Recruiting/open position'],
    ['responsibilities_redistributed', 'Responsibilities redistributed'],
    ['position_eliminated', 'Position eliminated'],
];

const employeeCanonicalMap = (values) => {
    const map = new Map();
    values.map(cleanFilterLabel).filter(Boolean).forEach(value => {
        const key = normalizeFilterValue(value);
        const current = map.get(key);
        if (!current || (current === current.toUpperCase() && value !== value.toUpperCase())) map.set(key, value);
    });
    return map;
};

function EmployeeSelectionComponent() {
    const { selectedEmployees, setSelectedEmployees } = useContext(SelectedEmployeesContext);
    const tableContainerRef = useRef(null);
    const topScrollRef = useRef(null);
    const [employees, setEmployees] = useState([]);
    const [filteredEmployees, setFilteredEmployees] = useState([]);
    const [filterValues, setFilterValues] = useState({});
    const [selectedFilters, setSelectedFilters] = useState({ isActivated: [true] });
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');
    const [deselectedEmployees, setDeselectedEmployees] = useState(new Set());
    const [selectedNotActivatedEmployees, setSelectedNotActivatedEmployees] = useState(new Set());
    const [isEditModalOpen, setIsEditModalOpen] = useState(false);
    const [selectedEmployee, setSelectedEmployee] = useState(null);
    const [originalEmployee, setOriginalEmployee] = useState(null);
    const [changeDetails, setChangeDetails] = useState({ effectiveDate: '', reason: '', payroll: false, insurance: false, retirement: false, trackOther: false, payRateType: '', newPayRate: '', positionDispositionType: '', replacementEmployeeId: '', replacementEffectiveDate: '' });
    const [editError, setEditError] = useState('');
    const [editOtherFields, setEditOtherFields] = useState({});
    const [employeeSearch, setEmployeeSearch] = useState('');
    const [showMoreFilters, setShowMoreFilters] = useState(false);
    const [resettingEmployeeId, setResettingEmployeeId] = useState('');
    const [credentialResetMessage, setCredentialResetMessage] = useState(null);

    const editReferenceMaps = useMemo(() => Object.fromEntries(editReferenceFields.map(field => [
        field.database,
        employeeCanonicalMap(employees.map(employee => employee[field.database])),
    ])), [employees]);
    const editSupervisorOptions = useMemo(() => employees.filter(employee => {
        const status = cleanFilterLabel(employee['Position Status']).toLowerCase();
        return !employee['Termination Date'] && !['terminated', 'inactive'].includes(status) && employee._id !== selectedEmployee?._id;
    }).sort((a, b) => `${a['Last Name']} ${a['First Name']}`.localeCompare(`${b['Last Name']} ${b['First Name']}`)), [employees, selectedEmployee?._id]);
    const editSupervisorMap = useMemo(() => {
        const map = new Map();
        editSupervisorOptions.forEach(employee => {
            const first = cleanFilterLabel(employee['First Name']);
            const last = cleanFilterLabel(employee['Last Name']);
            if (first && last) map.set(`${normalizeFilterValue(first)}|${normalizeFilterValue(last)}`, [first, last]);
        });
        return map;
    }, [editSupervisorOptions]);
    const originalDirectReports = useMemo(() => {
        if (!originalEmployee) return [];
        return employees.filter(employee => employee._id !== originalEmployee._id
            && employee['Supervisor First Name'] === originalEmployee['First Name']
            && employee['Supervisor Last Name'] === originalEmployee['Last Name']
            && !employee['Termination Date']);
    }, [employees, originalEmployee]);
    const managementPositionDeparture = Boolean(originalDirectReports.length && originalEmployee && selectedEmployee
        && ['Job Title', 'Location', 'Home Department'].some(field => String(originalEmployee[field] || '').trim() !== String(selectedEmployee[field] || '').trim()));
    const selectedPositionReplacement = useMemo(() => employees.find(employee => String(employee._id) === changeDetails.replacementEmployeeId) || null, [employees, changeDetails.replacementEmployeeId]);
    const newEditReferenceValues = useMemo(() => {
        if (!selectedEmployee) return [];
        const entries = editReferenceFields.flatMap(field => {
            const value = cleanFilterLabel(selectedEmployee[field.database]);
            return value && !editReferenceMaps[field.database]?.has(normalizeFilterValue(value))
                ? [{ field: field.database, label: field.label, value }]
                : [];
        });
        return entries;
    }, [selectedEmployee, editReferenceMaps]);

    useEffect(() => {
        applyFilters();
    }, [selectedFilters, employees, deselectedEmployees, selectedNotActivatedEmployees, startDate, endDate, employeeSearch]);

    useEffect(() => {
        const fetchData = async () => {
            try {
                const response = await axios.get('/employees');
                const processedData = response.data.map(employee => ({
                    ...employee,
                    'Name': [employee['Last Name'], employee['First Name']].filter(Boolean).join(', '),
                    'Supervisor': [employee['Supervisor Last Name'], employee['Supervisor First Name']].filter(Boolean).join(', '),
                    isActivated: employee.isActivated === true || String(employee.isActivated).toLowerCase() === 'true',
                }));
                const sortedData = canonicalizeEmployeeFilters(processedData)
                    .sort((a, b) => a['Last Name'].localeCompare(b['Last Name']));
                const activatedEmployees = sortedData.filter(employee => employee.isActivated === true);
                setEmployees(sortedData);
                setFilteredEmployees(activatedEmployees);
                extractFilterValues(sortedData);
                setSelectedEmployees(activatedEmployees);
            } catch (error) {
                console.error('Error fetching data:', error);
            }
        };

        fetchData();
        window.addEventListener('employees-imported', fetchData);
        return () => window.removeEventListener('employees-imported', fetchData);
    }, [setSelectedEmployees]);

    const handleStartDateChange = (e) => {
        setStartDate(e.target.value);
    };

    const handleEndDateChange = (e) => {
        setEndDate(e.target.value);
    };

    const extractFilterValues = (data) => {
        const values = {};
        if (data.length > 0) {
            for (const column of Object.keys(data[0])) {
                const uniqueValues = [...new Set(data.map((item) => item[column]))];
                values[column] = uniqueValues;
            }
        }

        setFilterValues(values);

        setSelectedFilters(prevFilters => {
            const nextFilters = {};

            Object.entries(prevFilters).forEach(([columnName, selectedOptions]) => {
                if (!Array.isArray(selectedOptions)) {
                    nextFilters[columnName] = selectedOptions;
                    return;
                }

                const availableOptions = values[columnName] || [];
                const validOptions = selectedOptions.filter(option => availableOptions.includes(option));

                if (validOptions.length > 0) {
                    nextFilters[columnName] = validOptions;
                }
            });

            return nextFilters;
        });
    };

    useEffect(() => {
        extractFilterValues(employees);
    }, [employees]);

    const setFilterSelection = (columnName, values) => {
        setSelectedFilters(prevFilters => {
            if (!values.length) {
                const nextFilters = { ...prevFilters };
                delete nextFilters[columnName];
                return nextFilters;
            }
            return { ...prevFilters, [columnName]: values };
        });
    };

    const resetFilters = () => {
        setSelectedFilters({});
        setStartDate('');
        setEndDate('');
        setEmployeeSearch('');
        setDeselectedEmployees(new Set());
        setSelectedNotActivatedEmployees(new Set());
        setShowMoreFilters(false);
    };

    const applyFilters = () => {
        const start = startDate ? new Date(startDate) : null;
        const end = endDate ? new Date(endDate) : null;

        const matchingEmployees = employees.filter(employee => {
            const hireDate = new Date(employee['Hire Date']);
            const hasValidHireDate = !Number.isNaN(hireDate.getTime());
            const isInDateRange = (!start && !end)
                || (hasValidHireDate && (!start || hireDate >= start) && (!end || hireDate <= end));
            const normalizedSearch = employeeSearch.trim().toLowerCase();
            const matchesSearch = !normalizedSearch || [employee.Name, employee.Email, employee.Phone]
                .some(value => String(value || '').toLowerCase().includes(normalizedSearch));
            const matchesOtherFilters = Object.entries(selectedFilters).every(([columnName, filterValues]) =>
                filterValues.length === 0 || filterValues.includes(employee[columnName])
            );

            return isInDateRange && matchesSearch && matchesOtherFilters;
        });

        const finalFilteredEmployees = matchingEmployees.filter(employee => (
            employee.isActivated === true
                ? !deselectedEmployees.has(employee._id)
                : selectedNotActivatedEmployees.has(employee._id)
        ));

        setFilteredEmployees(matchingEmployees);
        setSelectedEmployees(finalFilteredEmployees);
    };

    const handleCheckboxChange = (employee) => {
        if (employee.isActivated !== true) {
            setSelectedNotActivatedEmployees(current => {
                const next = new Set(current);
                if (next.has(employee._id)) next.delete(employee._id);
                else next.add(employee._id);
                return next;
            });
            return;
        }
        setDeselectedEmployees(prev => {
            const newSet = new Set(prev);
            if (newSet.has(employee._id)) {
                newSet.delete(employee._id);
            } else {
                newSet.add(employee._id);
            }
            return newSet;
        });
    };

    const handleSelectAllChange = () => {
        const isEmployeeSelected = employee => employee.isActivated === true
            ? !deselectedEmployees.has(employee._id)
            : selectedNotActivatedEmployees.has(employee._id);
        const allVisibleSelected = filteredEmployees.length > 0
            && filteredEmployees.every(isEmployeeSelected);
        setDeselectedEmployees(current => {
            const next = new Set(current);
            filteredEmployees.filter(employee => employee.isActivated === true).forEach(employee => {
                if (allVisibleSelected) next.add(employee._id);
                else next.delete(employee._id);
            });
            return next;
        });
        setSelectedNotActivatedEmployees(current => {
            const next = new Set(current);
            filteredEmployees.filter(employee => employee.isActivated !== true).forEach(employee => {
                if (allVisibleSelected) next.delete(employee._id);
                else next.add(employee._id);
            });
            return next;
        });
    };

    const openEmployeeEditor = (employee) => {
        setOriginalEmployee(employee);
        setSelectedEmployee({ ...employee });
        setChangeDetails({ effectiveDate: '', reason: '', payroll: false, insurance: false, retirement: false, trackOther: false, payRateType: '', newPayRate: '', positionDispositionType: '', replacementEmployeeId: '', replacementEffectiveDate: '' });
        setEditError('');
        setEditOtherFields({});
        setIsEditModalOpen(true);
    };

    const handleModalClose = () => {
        setIsEditModalOpen(false);
        setSelectedEmployee(null);
        setOriginalEmployee(null);
        setEditOtherFields({});
    };

    const handleInputChange = (e) => {
        const { name, value } = e.target;
        setSelectedEmployee(prevEmployee => ({
            ...prevEmployee,
            [name]: value,
        }));
    };

    const renderEditReferenceField = field => {
        const options = [...(editReferenceMaps[field.database]?.values() || [])]
            .sort((a, b) => a.localeCompare(b));
        const isOther = Boolean(editOtherFields[field.database]);
        return (
            <Grid size={{ xs: 12, sm: 6 }} key={field.database}>
                <TextField
                    fullWidth
                    select
                    required
                    label={field.label}
                    value={isOther ? EDIT_OTHER_OPTION : (selectedEmployee?.[field.database] || '')}
                    onChange={event => {
                        const useOther = event.target.value === EDIT_OTHER_OPTION;
                        setEditOtherFields(current => ({ ...current, [field.database]: useOther }));
                        setSelectedEmployee(current => ({ ...current, [field.database]: useOther ? '' : event.target.value }));
                    }}
                    helperText={isOther ? `Enter the new ${field.label} below.` : 'Select an existing option, or choose Other to add a new option.'}
                >
                    {options.map(option => <MenuItem key={option} value={option}>{option}</MenuItem>)}
                    <MenuItem value={EDIT_OTHER_OPTION}>Other — Add New Option</MenuItem>
                </TextField>
                {isOther ? <TextField
                    fullWidth
                    required
                    sx={{ mt: 1 }}
                    label={`New ${field.label}`}
                    name={field.database}
                    value={selectedEmployee?.[field.database] || ''}
                    onChange={handleInputChange}
                    error={!cleanFilterLabel(selectedEmployee?.[field.database])}
                    helperText={`This creates a new ${field.label} option after confirmation.`}
                /> : null}
            </Grid>
        );
    };

    const handleSaveChanges = async () => {
        const canonicalEmployee = { ...selectedEmployee };
        const missingReferenceField = editReferenceFields.find(field => !cleanFilterLabel(canonicalEmployee[field.database]));
        if (missingReferenceField) return setEditError(`Select or enter ${missingReferenceField.label}.`);
        if (!cleanFilterLabel(canonicalEmployee['Supervisor First Name']) || !cleanFilterLabel(canonicalEmployee['Supervisor Last Name'])) return setEditError('Select a Supervisor.');
        editReferenceFields.forEach(field => {
            const value = cleanFilterLabel(canonicalEmployee[field.database]);
            canonicalEmployee[field.database] = editReferenceMaps[field.database]?.get(normalizeFilterValue(value)) || value;
        });
        const supervisor = editSupervisorMap.get(`${normalizeFilterValue(canonicalEmployee['Supervisor First Name'])}|${normalizeFilterValue(canonicalEmployee['Supervisor Last Name'])}`);
        if (supervisor) [canonicalEmployee['Supervisor First Name'], canonicalEmployee['Supervisor Last Name']] = supervisor;
        const changedFields = editableEmployeeFields.filter(field => String(originalEmployee?.[field] || '').trim() !== String(canonicalEmployee?.[field] || '').trim());
        const trackingOnlyRequest = changeDetails.payroll || changeDetails.insurance || changeDetails.retirement;
        if (!changedFields.length && !trackingOnlyRequest) return setEditError('Select at least one employee information change or choose Payroll, Insurance, or 401(k) tracking.');
        if (changeDetails.payroll && !['Hourly Rate', 'Annual Salary'].includes(changeDetails.payRateType)) return setEditError('Select Hourly Rate or Annual Salary for the payroll change.');
        if (changeDetails.payroll && (!/^\d+(\.\d{1,2})?$/.test(changeDetails.newPayRate) || Number(changeDetails.newPayRate) <= 0)) return setEditError('Enter a valid positive new Pay Rate with no more than two decimal places.');
        const employmentChangedFields = changedFields.filter(field => field !== 'Phone');
        const hasEffectiveDatedChange = changedFields.some(field => effectiveDatedEmployeeFields.has(field));
        if (hasEffectiveDatedChange && !/^\d{4}-\d{2}-\d{2}$/.test(changeDetails.effectiveDate)) return setEditError('Enter the Effective Date for this employee information change.');
        const futureDatedChange = hasEffectiveDatedChange && changeDetails.effectiveDate > new Date().toISOString().slice(0, 10);
        if (managementPositionDeparture && !changeDetails.positionDispositionType) return setEditError('Select what will happen to the former management position.');
        if (managementPositionDeparture && changeDetails.positionDispositionType === 'same_position_replacement'
            && (!selectedPositionReplacement || !/^\d{4}-\d{2}-\d{2}$/.test(changeDetails.replacementEffectiveDate))) return setEditError('Select the replacement employee and replacement effective date.');
        const statusOnlyRouting = employmentChangedFields.length === 1 && employmentChangedFields[0] === 'Position Status'
            && !changeDetails.payroll && !changeDetails.insurance && !changeDetails.retirement;
        const phoneOnlyRouting = changedFields.length > 0 && employmentChangedFields.length === 0 && !trackingOnlyRequest;
        const employeeReview = changedFields.length
            ? changedFields.map(field => `${field}: ${originalEmployee[field] || '(blank)'} → ${selectedEmployee[field] || '(blank)'}`).join('\n')
            : 'Company App employee information: No changes';
        const payRateReview = changeDetails.payroll ? `\nNew Pay Rate: ${changeDetails.payRateType} — ${new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(Number(changeDetails.newPayRate))}` : '';
        const review = `${employeeReview}${payRateReview}`;
        const newValueWarning = newEditReferenceValues.length ? `\n\nNEW DATABASE INFORMATION:\n${newEditReferenceValues.map(entry => `${entry.label}: ${entry.value}`).join('\n')}\nConfirm that these values are intentionally new and correctly spelled.` : '';
        const routingMessage = !changedFields.length && trackingOnlyRequest
            ? 'No Company App employee information will be changed. The selected Payroll, Insurance, or 401(k) work will be sent to Employment Change on HR Platform for the admin to complete.'
            : statusOnlyRouting
            ? 'Company App information will be updated immediately. This status-only change will be sent to FMLA / ADA / Medical Leave and will not create an Employment Change record.'
            : phoneOnlyRouting
            ? 'The phone number will be updated immediately in Company App and Training. It will not create an Employment Change record.'
            : employmentChangedFields.length === 0 && trackingOnlyRequest
            ? 'The phone number will be updated immediately in Company App and Training. Only the selected Payroll, Insurance, or 401(k) work will be sent to Employment Change.'
            : futureDatedChange
            ? `The change will be recorded now and Company App will apply the affected employee information on ${changeDetails.effectiveDate}. The Employment Change record will be available on HR Platform immediately.`
            : 'Company App information will be updated on the entered Effective Date. This change record will automatically be sent to Employment Change on HR Platform.';
        if (!window.confirm(`Review the following employee changes:\n\n${review}${newValueWarning}\n\n${routingMessage}`)) return;
        try {
            const updatedEmployee = { ...originalEmployee };
            changedFields.forEach(field => { updatedEmployee[field] = canonicalEmployee[field]; });
            updatedEmployee._employmentChange = {
                ...changeDetails,
                changedFields,
                positionDisposition: managementPositionDeparture ? {
                    type: changeDetails.positionDispositionType,
                    replacementEmployeeId: changeDetails.replacementEmployeeId,
                    replacementEmployeeName: selectedPositionReplacement ? `${selectedPositionReplacement['First Name']} ${selectedPositionReplacement['Last Name']}` : '',
                    replacementEffectiveDate: changeDetails.replacementEffectiveDate,
                } : null,
            };
            const response = await axios.put(`/employees/${selectedEmployee._id}`, updatedEmployee);
            const displayEmployee = { ...canonicalEmployee, Name: [canonicalEmployee['Last Name'], canonicalEmployee['First Name']].filter(Boolean).join(', '), Supervisor: [canonicalEmployee['Supervisor Last Name'], canonicalEmployee['Supervisor First Name']].filter(Boolean).join(', ') };
            if (!response.data?.scheduled) setEmployees((prevEmployees) => prevEmployees.map((emp) => (emp._id === selectedEmployee._id ? displayEmployee : emp)));
            applyFilters();
            handleModalClose();
        } catch (error) {
            console.error('Error updating employee:', error);
            setEditError(error.response?.data || 'The employee could not be updated.');
        }
    };

    const resetLoginCredentials = async (employee) => {
        const employeeName = [employee['First Name'], employee['Last Name']].filter(Boolean).join(' ');
        if (!window.confirm(`Reset Company App login credentials for ${employeeName}?\n\nA new temporary password will be sent by SMS to the phone number on file. The password will not be displayed to the administrator.`)) return;
        setResettingEmployeeId(employee._id);
        setCredentialResetMessage(null);
        try {
            const response = await axios.post('/call-function-reset-login-credentials', { employeeId: employee._id });
            setCredentialResetMessage({ severity: 'success', text: response.data?.message || 'Temporary password sent successfully.' });
        } catch (error) {
            setCredentialResetMessage({ severity: 'error', text: error.response?.data?.message || 'The temporary password could not be sent.' });
        } finally {
            setResettingEmployeeId('');
        }
    };

    const columns = [
        { id: 'Name', label: 'Name', filter: true, sticky: true },
        { id: 'edit', label: 'Employee Actions', filter: false },
        { id: 'Hire Date', label: 'Hire Date', filter: false },
        { id: 'Position Status', label: 'Status', filter: true },
        { id: 'Home Department', label: 'Home Department', filter: true },
        { id: 'Job Title', label: 'Job Title', filter: true },
        { id: 'Location', label: 'Location', filter: true },
        { id: 'Supervisor', label: 'Supervisor', filter: true },
        { id: 'Phone', label: 'Phone', filter: true },
        { id: 'Email', label: 'Email', filter: true },
        { id: 'Worker Category', label: 'Employment', filter: true },
        { id: 'Pay Category', label: 'Pay', filter: true },
        { id: 'EEOC Establishment', label: 'EEOC', filter: true },
        { id: 'isActivated', label: 'Activated', filter: true },
        { id: 'select', label: 'Select', filter: false },
    ];

    const primaryFilterColumns = [
        { id: 'Position Status', label: 'Status' },
        { id: 'Home Department', label: 'Department' },
        { id: 'Job Title', label: 'Job Title' },
        { id: 'Location', label: 'Location' },
    ];

    const additionalFilterColumns = [
        { id: 'Supervisor', label: 'Supervisor' },
        { id: 'Worker Category', label: 'Employment' },
        { id: 'Pay Category', label: 'Pay Category' },
        { id: 'EEOC Establishment', label: 'EEOC Establishment' },
        { id: 'isActivated', label: 'Activated' },
    ];

    const activeFilterCount = Object.values(selectedFilters)
        .reduce((total, values) => total + (Array.isArray(values) ? values.length : 0), 0);
    const isEmployeeSelected = employee => employee.isActivated === true
        ? !deselectedEmployees.has(employee._id)
        : selectedNotActivatedEmployees.has(employee._id);
    const selectedVisibleEmployees = filteredEmployees.filter(isEmployeeSelected);
    const selectedVisibleCount = selectedVisibleEmployees.length;

    const renderFilter = ({ id, label }) => (
        <Autocomplete
            key={id}
            multiple
            disableCloseOnSelect
            options={(filterValues[id] || []).filter(value => value !== null && value !== undefined && value !== '').sort((a, b) => String(a).localeCompare(String(b)))}
            value={selectedFilters[id] || []}
            onChange={(_event, values) => setFilterSelection(id, values)}
            getOptionLabel={(option) => String(option)}
            renderValue={(values, getTagProps) => values.slice(0, 2).map((option, index) => (
                <Chip label={String(option)} size="small" {...getTagProps({ index })} />
            )).concat(values.length > 2 ? [<Chip key="more" label={`+${values.length - 2}`} size="small" />] : [])}
            renderOption={(props, option, { selected }) => (
                <li {...props}>
                    <Checkbox checked={selected} size="small" sx={{ mr: 1 }} />
                    {String(option)}
                </li>
            )}
            renderInput={(params) => <TextField {...params} label={label} placeholder={selectedFilters[id]?.length ? '' : 'All'} size="small" />}
            size="small"
        />
    );

    const handleTopHorizontalScroll = (event) => {
        if (tableContainerRef.current) {
            tableContainerRef.current.scrollLeft = event.currentTarget.scrollLeft;
        }
    };

    const handleTableScroll = (event) => {
        if (topScrollRef.current) {
            topScrollRef.current.scrollLeft = event.currentTarget.scrollLeft;
        }
    };

    return (
        <div>
            <Box className="employee-section-heading">
                <Stack direction="row" sx={{ alignItems: 'center' }} spacing={1.25}>
                    <Box className="employee-section-icon"><PeopleAltOutlinedIcon fontSize="small" /></Box>
                    <Box>
                        <Typography variant="h5" component="h3" fontWeight={750}>Employees</Typography>
                        <Typography variant="body2" color="text.secondary">Filter recipients, review details, or double-click a row to edit.</Typography>
                    </Box>
                </Stack>
                <Stack direction="row" spacing={1}>
                    <Chip label={`${filteredEmployees.length} shown`} variant="outlined" size="small" />
                    <Chip label={`${selectedVisibleCount} selected`} color="primary" size="small" />
                </Stack>
            </Box>
            {credentialResetMessage ? <Alert severity={credentialResetMessage.severity} sx={{ mb: 2 }} onClose={() => setCredentialResetMessage(null)}>{credentialResetMessage.text}</Alert> : null}
            <Paper
                elevation={0}
                sx={{
                    mb: 2,
                    overflow: 'hidden',
                    border: '1px solid #dbe3ee',
                    borderRadius: 3,
                    background: 'linear-gradient(180deg, #ffffff 0%, #f8fafc 100%)',
                }}
            >
                <Box sx={{ px: { xs: 2, md: 2.5 }, py: 2, borderBottom: '1px solid #e8edf3' }}>
                    <Stack direction={{ xs: 'column', sm: 'row' }} sx={{ alignItems: { xs: 'stretch', sm: 'center' }, justifyContent: 'space-between' }} spacing={1.5}>
                        <Stack direction="row" sx={{ alignItems: 'center' }} spacing={1.25}>
                            <Box sx={{ display: 'grid', placeItems: 'center', width: 38, height: 38, borderRadius: 2, bgcolor: '#e8f2ff', color: '#1769aa' }}>
                                <FilterAltOutlinedIcon fontSize="small" />
                            </Box>
                            <Box>
                                <Typography variant="subtitle1" fontWeight={700}>Filter Employees</Typography>
                                <Typography variant="body2" color="text.secondary">{filteredEmployees.length} of {employees.length} employees shown</Typography>
                            </Box>
                        </Stack>
                        <Stack direction="row" spacing={1}>
                            <Button startIcon={<TuneIcon />} onClick={() => setShowMoreFilters(value => !value)} size="small" variant={showMoreFilters ? 'contained' : 'outlined'}>
                                {showMoreFilters ? 'Hide More Filters' : 'More Filters'}
                            </Button>
                            <Button onClick={resetFilters} size="small" color="inherit">Reset</Button>
                        </Stack>
                    </Stack>
                </Box>
                <Box sx={{ p: { xs: 2, md: 2.5 } }}>
                    <Grid container spacing={2}>
                        <Grid size={{ xs: 12, md: 4 }} >
                            <TextField
                                fullWidth
                                label="Search employee"
                                placeholder="Name, email, or phone"
                                value={employeeSearch}
                                onChange={(event) => setEmployeeSearch(event.target.value)}
                                size="small"
                                slotProps={{ input: { startAdornment: <SearchIcon sx={{ mr: 1, color: 'text.disabled' }} fontSize="small" /> } }}
                            />
                        </Grid>
                        {primaryFilterColumns.map((column) => <Grid size={{ xs: 12, sm: 6, md: 2 }} key={column.id}>{renderFilter(column)}</Grid>)}
                    </Grid>
                    <Collapse in={showMoreFilters}>
                        <Box sx={{ mt: 2, pt: 2, borderTop: '1px solid #e8edf3' }}>
                            <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ display: 'block', mb: 1.5, textTransform: 'uppercase', letterSpacing: '.06em' }}>Additional Filters</Typography>
                            <Grid container spacing={2}>
                                {additionalFilterColumns.map((column) => <Grid size={{ xs: 12, sm: 6, md: 2.4 }} key={column.id}>{renderFilter(column)}</Grid>)}
                                <Grid size={{ xs: 12, md: 5 }} >
                                    <Autocomplete
                                        multiple
                                        options={(filterValues.Name || []).filter(Boolean).sort()}
                                        value={selectedFilters.Name || []}
                                        onChange={(_event, values) => setFilterSelection('Name', values)}
                                        renderInput={(params) => <TextField {...params} label="Name" helperText="Choose one or more employee names." size="small" />}
                                    />
                                </Grid>
                                <Grid size={{ xs: 12, sm: 6, md: 3.5 }} >
                                    <Stack direction="row" spacing={1}>
                                        <TextField fullWidth id="start-date" label="Hire Date From" type="date" value={startDate} onChange={handleStartDateChange} slotProps={{ inputLabel: { shrink: true } }} size="small" />
                                        <TextField fullWidth id="end-date" label="Hire Date To" type="date" value={endDate} onChange={handleEndDateChange} slotProps={{ inputLabel: { shrink: true } }} size="small" />
                                    </Stack>
                                </Grid>
                            </Grid>
                        </Box>
                    </Collapse>
                    {activeFilterCount ? <Stack direction="row" spacing={1} sx={{ mt: 2, alignItems: 'center' }}><Typography variant="caption" color="text.secondary">Active selections:</Typography><Chip label={activeFilterCount} color="primary" size="small" /></Stack> : null}
                </Box>
            </Paper>
            <div className="employee-scrollbar-proxy" ref={topScrollRef} onScroll={handleTopHorizontalScroll}>
                <div className="employee-scrollbar-proxy-inner" />
            </div>
            <TableContainer
                className="employee-table-container"
                component={Paper}
                ref={tableContainerRef}
                onScroll={handleTableScroll}
            >
                <Table className="employee-selection-table" aria-label="employee selection table" stickyHeader>
                    <TableHead>
                        <TableRow>
                            {columns.map((column) => (
                                <TableCell
                                    key={column.id}
                                    className={column.sticky ? 'employee-name-cell employee-name-header' : ''}
                                >
                                    {column.id === 'select' ? (
                                        <div style={{ display: 'flex', alignItems: 'center' }}>
                                            <Checkbox
                                                checked={filteredEmployees.length > 0 && selectedVisibleCount === filteredEmployees.length}
                                                indeterminate={selectedVisibleCount > 0 && selectedVisibleCount < filteredEmployees.length}
                                                onChange={handleSelectAllChange}
                                                color="primary"
                                            />
                                            <span>Select</span>
                                        </div>
                                    ) : column.label}
                                </TableCell>
                            ))}
                        </TableRow>
                    </TableHead>

                    <TableBody>
                        {filteredEmployees.map((employee) => (
                            <TableRow
                                key={employee._id}
                                className={!isEmployeeSelected(employee) ? 'employee-row-deselected' : ''}
                            >
                                {columns.map((column) => (
                                    <TableCell key={column.id} className={column.sticky ? 'employee-name-cell' : ''}>
                                        {column.id === 'edit' ? <Stack direction="row" spacing={1}>
                                            <Button startIcon={<EditOutlinedIcon />} onClick={() => openEmployeeEditor(employee)} size="small" variant="outlined">Edit</Button>
                                            <Button
                                                color="warning"
                                                disabled={resettingEmployeeId === employee._id}
                                                startIcon={<LockResetOutlinedIcon />}
                                                onClick={() => resetLoginCredentials(employee)}
                                                size="small"
                                                variant="outlined"
                                            >
                                                {resettingEmployeeId === employee._id ? 'Sending…' : 'Reset Login'}
                                            </Button>
                                        </Stack> : column.id === 'select' ? (
                                            <Checkbox
                                                checked={isEmployeeSelected(employee)}
                                                onChange={() => handleCheckboxChange(employee)}
                                                color="primary"
                                            />
                                        ) : (
                                            column.id === 'Hire Date'
                                                ? formatEmployeeDate(employee[column.id])
                                                : column.id === 'isActivated'
                                                    ? <Chip className="employee-activation-chip" label={employee[column.id] ? 'True' : 'False'} color={employee[column.id] ? 'success' : 'default'} size="small" variant={employee[column.id] ? 'filled' : 'outlined'} />
                                                    : employee[column.id] || ''
                                        )}
                                    </TableCell>
                                ))}
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </TableContainer>

            <Dialog open={isEditModalOpen} onClose={handleModalClose} maxWidth="md" fullWidth>
                <DialogTitle>Edit Employee Information</DialogTitle>
                <DialogContent>
                    {selectedEmployee && (
                        <Grid container spacing={2}>
                            <Grid size={{ xs: 12 }} >
                                <Alert severity="info">Edit the information below. Job, location, department, supervisor, and status changes follow the entered Effective Date. Future changes are recorded now and applied on that date.</Alert>
                                {editError ? <Alert severity="error" sx={{ mt: 1 }}>{editError}</Alert> : null}
                            </Grid>
                            <Grid size={{ xs: 6 }} >
                                <TextField
                                    fullWidth
                                    label="First Name"
                                    name="First Name"
                                    value={selectedEmployee['First Name']}
                                    onChange={handleInputChange}
                                />
                            </Grid>
                            <Grid size={{ xs: 6 }} >
                                <TextField
                                    fullWidth
                                    label="Last Name"
                                    name="Last Name"
                                    value={selectedEmployee['Last Name']}
                                    onChange={handleInputChange}
                                />
                            </Grid>
                            <Grid size={{ xs: 6 }} >
                                <TextField
                                    fullWidth
                                    label="Hire Date"
                                    name="Hire Date"
                                    type="date"
                                    value={employeeDateInputValue(selectedEmployee['Hire Date'])}
                                    onChange={handleInputChange}
                                    slotProps={{ inputLabel: { shrink: true } }}
                                />
                            </Grid>
                            <Grid size={{ xs: 6 }} >
                                <TextField
                                    fullWidth
                                    select
                                    label="Status"
                                    name="Position Status"
                                    value={selectedEmployee['Position Status'] || 'Active'}
                                    onChange={handleInputChange}
                                    helperText="Leave keeps the employee active in Company App and sends them to the Leave workflow. Use Terminate Employee for separations."
                                    slotProps={{ select: { native: true } }}
                                >
                                    <option value="Active">Active</option>
                                    <option value="Leave">Leave</option>
                                </TextField>
                            </Grid>
                            {editReferenceFields.filter(field => field.database === 'Home Department').map(renderEditReferenceField)}
                            <Grid size={{ xs: 12, sm: 6 }} >
                                <Autocomplete
                                    options={editSupervisorOptions}
                                    getOptionLabel={employee => `${employee['Last Name']}, ${employee['First Name']}${employee['Job Title'] ? ` — ${employee['Job Title']}` : ''}`}
                                    value={editSupervisorOptions.find(employee => employee['First Name'] === selectedEmployee['Supervisor First Name'] && employee['Last Name'] === selectedEmployee['Supervisor Last Name']) || null}
                                    onChange={(_event, employee) => setSelectedEmployee(current => ({ ...current, 'Supervisor First Name': employee?.['First Name'] || '', 'Supervisor Last Name': employee?.['Last Name'] || '' }))}
                                    renderInput={params => <TextField {...params} fullWidth required label="Supervisor" helperText="Only another current Active or Leave employee can be selected." />}
                                />
                            </Grid>
                            {editReferenceFields.filter(field => ['Job Title', 'Location'].includes(field.database)).map(renderEditReferenceField)}
                            <Grid size={{ xs: 12, sm: 6 }}><TextField fullWidth type="date" label="Effective Date" value={changeDetails.effectiveDate} onChange={event => setChangeDetails(current => ({ ...current, effectiveDate: event.target.value }))} slotProps={{ inputLabel: { shrink: true } }} helperText="Required for job, location, department, supervisor, or employment-status changes. Future changes remain scheduled until this date." /></Grid>
                            <Grid size={{ xs: 12, sm: 6 }}><TextField fullWidth label="Change Reason / Notes" value={changeDetails.reason} onChange={event => setChangeDetails(current => ({ ...current, reason: event.target.value }))} /></Grid>
                            {managementPositionDeparture ? <Grid size={{ xs: 12 }}><Alert severity="warning" sx={{ mb: 1 }}>This employee currently manages {originalDirectReports.length} employee(s) and is leaving the former management position. Record what will happen to that position.</Alert><TextField select required fullWidth label="Position Disposition" value={changeDetails.positionDispositionType} onChange={event => setChangeDetails(current => ({ ...current, positionDispositionType: event.target.value, replacementEmployeeId: '', replacementEffectiveDate: '' }))} helperText="This describes the former position, not routine supervisor reassignment.">{positionDispositionOptions.map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}</TextField>{changeDetails.positionDispositionType === 'same_position_replacement' ? <Grid container spacing={2} sx={{ mt: 0.5 }}><Grid size={{ xs: 12, sm: 6 }}><Autocomplete options={editSupervisorOptions} value={selectedPositionReplacement} getOptionLabel={employee => `${employee['Last Name']}, ${employee['First Name']}${employee['Job Title'] ? ` — ${employee['Job Title']}` : ''}`} onChange={(_event, employee) => setChangeDetails(current => ({ ...current, replacementEmployeeId: employee?._id || '' }))} renderInput={params => <TextField {...params} required label="Replacement Employee" />}/></Grid><Grid size={{ xs: 12, sm: 6 }}><TextField fullWidth required type="date" label="Replacement Effective Date" value={changeDetails.replacementEffectiveDate} onChange={event => setChangeDetails(current => ({ ...current, replacementEffectiveDate: event.target.value }))} slotProps={{ inputLabel: { shrink: true } }}/></Grid></Grid> : null}</Grid> : null}
                            <Grid size={{ xs: 12 }} >
                                <TextField
                                    fullWidth
                                    label="Email"
                                    name="Email"
                                    value={selectedEmployee['Email']}
                                    onChange={handleInputChange}
                                />
                            </Grid>
                            <Grid size={{ xs: 12 }} >
                                <TextField
                                    fullWidth
                                    label="Phone"
                                    name="Phone"
                                    value={selectedEmployee['Phone']}
                                    onChange={handleInputChange}
                                />
                            </Grid>
                            {editReferenceFields.filter(field => ['EEOC Establishment', 'Worker Category', 'Pay Category'].includes(field.database)).map(renderEditReferenceField)}
                            {newEditReferenceValues.length ? <Grid size={{ xs: 12 }} ><Alert severity="error"><Typography fontWeight={700}>New database information detected:</Typography>{newEditReferenceValues.map(entry => <div key={`${entry.field}:${entry.value}`}>{entry.label}: {entry.value}</div>)}<Typography sx={{ mt: 1 }}>You may proceed, but the final confirmation will ask you to approve these new values.</Typography></Alert></Grid> : null}
                            <Grid size={{ xs: 12 }} ><Typography variant="h6">Other Changes</Typography><Typography variant="body2" color="text.secondary">Select one or more related payroll or benefit changes below, or leave all unchecked when none apply. A change only between Active and Leave is routed to FMLA / ADA / Medical Leave instead of Employment Change.</Typography></Grid>
                            <Grid size={{ xs: 12, sm: 4 }} ><FormControlLabel control={<Checkbox checked={changeDetails.payroll} onChange={event => setChangeDetails(current => ({ ...current, payroll: event.target.checked, payRateType: event.target.checked ? (/salary/i.test(selectedEmployee['Pay Category']) ? 'Annual Salary' : /hourly/i.test(selectedEmployee['Pay Category']) ? 'Hourly Rate' : '') : '', newPayRate: event.target.checked ? current.newPayRate : '' }))} />} label="Payroll change needed" /></Grid>
                            <Grid size={{ xs: 12, sm: 4 }} ><FormControlLabel control={<Checkbox checked={changeDetails.insurance} onChange={event => setChangeDetails(current => ({ ...current, insurance: event.target.checked }))} />} label="Insurance change needed" /></Grid>
                            <Grid size={{ xs: 12, sm: 4 }} ><FormControlLabel control={<Checkbox checked={changeDetails.retirement} onChange={event => setChangeDetails(current => ({ ...current, retirement: event.target.checked }))} />} label="401(k) change needed" /></Grid>
                            {changeDetails.payroll ? <>
                                <Grid size={{ xs: 12, sm: 6 }} ><TextField select fullWidth required label="New Pay Rate Basis" value={changeDetails.payRateType} onChange={event => setChangeDetails(current => ({ ...current, payRateType: event.target.value }))} helperText="The current rate is intentionally hidden on Company App Console."><MenuItem value="Hourly Rate">Hourly Rate</MenuItem><MenuItem value="Annual Salary">Annual Salary</MenuItem></TextField></Grid>
                                <Grid size={{ xs: 12, sm: 6 }} ><TextField fullWidth required type="number" label={changeDetails.payRateType === 'Annual Salary' ? 'New Annual Salary Amount' : changeDetails.payRateType === 'Hourly Rate' ? 'New Hourly Rate' : 'New Pay Rate'} value={changeDetails.newPayRate} onChange={event => setChangeDetails(current => ({ ...current, newPayRate: event.target.value }))} slotProps={{ htmlInput: { min: '0.01', step: '0.01' } }} helperText="Enter only the new rate. It will be sent to Employment Change." /></Grid>
                            </> : null}
                            <Grid size={{ xs: 12 }} ><Alert severity="info">Phone-only changes update Company App and Training without creating an Employment Change record. Status-only Active/Leave changes go to FMLA / ADA / Medical Leave. Other employee changes go to Employment Change. Action dates and follow-up details are entered on HR Platform.</Alert></Grid>
                        </Grid>
                    )}
                </DialogContent>
                <DialogActions>
                    <Button onClick={handleModalClose}>Cancel</Button>
                    <Button onClick={handleSaveChanges} color="primary" variant="contained">Review Changes & Confirm</Button>
                </DialogActions>
            </Dialog>
        </div>
    );
}

export default EmployeeSelectionComponent;


