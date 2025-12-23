(() => {
    const dayOptions = [
        { label: "Mon", value: "Monday" },
        { label: "Tue", value: "Tuesday" },
        { label: "Wed", value: "Wednesday" },
        { label: "Thu", value: "Thursday" },
        { label: "Fri", value: "Friday" },
        { label: "Sat", value: "Saturday" },
        { label: "Sun", value: "Sunday" },
    ];

    const defaultCourses = [
        "Math",
        "English",
        "Science",
        "Social Studies",
        "History",
        "Geography",
        "Computers",
        "Art",
        "Music",
        "Physical Education",
    ];

    const defaultGrades = ["1", "2", "3", "4", "5", "6", "7", "8"];
    const DEFAULT_CLASS_SLOT_COUNT = 8;
    const DEFAULT_SLOT_DURATION = 45;

    let slotIdCounter = 0;
    const nextSlotId = () => {
        slotIdCounter += 1;
        return `slot-${Date.now()}-${slotIdCounter}`;
    };

    const padTime = (value) => String(value).padStart(2, "0");
    const minutesToClock = (minutes) => `${padTime(Math.floor(minutes / 60))}:${padTime(minutes % 60)}`;
    const clockToMinutes = (timeText) => {
        if (!timeText || !timeText.includes(":")) {
            return null;
        }
        const [hours, mins] = timeText.split(":").map((value) => parseInt(value, 10));
        if (Number.isNaN(hours) || Number.isNaN(mins)) {
            return null;
        }
        return hours * 60 + mins;
    };
    const addMinutes = (timeText, delta) => {
        const base = clockToMinutes(timeText);
        if (base === null) {
            return "";
        }
        const total = (base + delta + 1440) % 1440;
        return minutesToClock(total);
    };

    const buildDefaultTimeSlots = (count = DEFAULT_CLASS_SLOT_COUNT) => {
        const slots = [];
        let cursor = 8 * 60;
        for (let i = 0; i < count; i += 1) {
            slots.push({
                id: nextSlotId(),
                label: `P${i + 1}`,
                start: minutesToClock(cursor),
                duration: DEFAULT_SLOT_DURATION,
                type: "class",
            });
            cursor += DEFAULT_SLOT_DURATION;
        }
        return slots;
    };

    const formatSlotLabel = (slot) => {
        const bits = [];
        if (slot.start) {
            const end = addMinutes(slot.start, slot.duration || 0);
            bits.push(`${slot.start}-${end}`);
        } else if (slot.duration) {
            bits.push(`${slot.duration}m`);
        }
        if (slot.type === "break") {
            bits.push("Break");
        }
        const suffix = bits.length ? ` (${bits.join(" | ")})` : "";
        return `${slot.label || "Slot"}${suffix}`;
    };

    const getDurationValue = (value) => {
        const parsed = parseInt(value, 10);
        if (Number.isNaN(parsed) || parsed <= 0) {
            return DEFAULT_SLOT_DURATION;
        }
        return parsed;
    };

    const propagateTimesFrom = (startIndex = 0) => {
        const slots = state.timeSlots;
        const beginIndex = Math.max(0, startIndex);
        for (let i = beginIndex + 1; i < slots.length; i += 1) {
            const prev = slots[i - 1];
            if (!prev.start || clockToMinutes(prev.start) === null) {
                break;
            }
            const prevDuration = getDurationValue(prev.duration);
            slots[i].start = addMinutes(prev.start, prevDuration);
        }
    };

    const state = {
        workingDays: new Set(dayOptions.slice(0, 5).map((option) => option.value)),
        timeSlots: buildDefaultTimeSlots(),
        morningCount: 3,
        courses: [...defaultCourses],
        grades: [...defaultGrades],
        requirements: new Map(),
    };
    state.periodsPerDay = state.timeSlots.filter((slot) => slot.type !== "break").length;
    state.morningCount = Math.min(3, state.periodsPerDay);

    let currentResultId = null;
    let currentResultData = null;
    const savedTeachers = [];
    let teacherForm = null;
    let applySlotChanges = () => { };

    const dayPicker = document.getElementById("day-picker");
    const timeSlotsEditor = document.getElementById("time-slots-editor");
    const addClassSlotBtn = document.getElementById("add-class-slot-btn");
    const addBreakSlotBtn = document.getElementById("add-break-slot-btn");
    const setupSummary = document.getElementById("setup-summary");
    const messageArea = document.getElementById("message-area");
    const teachersContainer = document.getElementById("teachers-container");
    const savedTeachersContainer = document.getElementById("saved-teachers-container");
    const requirementsBody = document.getElementById("requirements-body");
    const requirementsFilter = document.getElementById("requirements-class-filter");
    const generateBtn = document.getElementById("generate-btn");
    const saveBtn = document.getElementById("save-btn");
    const loadingIndicator = document.getElementById("loading-indicator");
    const classResultsContainer = document.getElementById("class-results");
    const teacherResultsContainer = document.getElementById("teacher-results");

    // New Elements
    const clearMessage = () => {
        messageArea.textContent = "";
        messageArea.classList.remove("error", "success");
    };

    const showMessage = (text, type = "info") => {
        messageArea.textContent = text;
        messageArea.classList.remove("error", "success");
        if (type === "error") {
            messageArea.classList.add("error");
        } else if (type === "success") {
            messageArea.classList.add("success");
        }
    };

    const setLoading = (isLoading) => {
        if (isLoading) {
            loadingIndicator.classList.remove("hidden");
            generateBtn.disabled = true;
        } else {
            loadingIndicator.classList.add("hidden");
            generateBtn.disabled = false;
        }
    };

    const sortedWorkingDays = () =>
        dayOptions.filter((option) => state.workingDays.has(option.value)).map((option) => option.value);

    const periodLabels = () => state.timeSlots.map((slot) => formatSlotLabel(slot));

    const classSlotEntries = () =>
        state.timeSlots.map((slot, index) => ({ slot, index })).filter((entry) => entry.slot.type !== "break");

    const classSlotCount = () => classSlotEntries().length;

    const updateMorningCount = () => {
        state.periodsPerDay = Math.max(1, classSlotCount());
        state.morningCount = Math.min(3, state.periodsPerDay);
    };

    const updateSetupSummary = () => {
        if (!setupSummary) {
            return;
        }
        const activeDays = dayOptions.filter((option) => state.workingDays.has(option.value));
        const dayChips = activeDays
            .map((option) => `<span class="summary-chip">${option.label}</span>`)
            .join("");
        const slotsMarkup = state.timeSlots
            .map((slot, index) => {
                const label = slot.label || `Slot ${index + 1}`;
                let windowText = "";
                if (slot.start && clockToMinutes(slot.start) !== null) {
                    const end = addMinutes(slot.start, getDurationValue(slot.duration));
                    windowText = `${slot.start} - ${end}`;
                } else {
                    windowText = `${getDurationValue(slot.duration)} mins`;
                }
                const meta = slot.type === "break" ? "Break" : "Class";
                return `
                    <li class="summary-slot-item">
                        <span class="summary-slot-index">${index + 1}</span>
                        <div>
                            <div class="summary-slot-title">${label}</div>
                            <div class="summary-slot-meta">${windowText} · ${meta}</div>
                        </div>
                    </li>
                `;
            })
            .join("");

        setupSummary.innerHTML = `
            <div class="summary-row">
                <span class="summary-label">Days</span>
                <div class="summary-chips">
                    ${dayChips ||
            '<span class="summary-placeholder">Select working days to begin.</span>'
            }
                </div>
            </div>
            <div class="summary-row">
                <span class="summary-label">Slots</span>
                <ul class="summary-slots">
                    ${slotsMarkup ||
            '<li class="summary-placeholder">Configure time slots to mirror your schedule.</li>'
            }
                </ul>
            </div>
        `;
    };

    const initDayPicker = () => {
        dayOptions.forEach((option) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = state.workingDays.has(option.value) ? "chip active" : "chip";
            button.textContent = option.label;
            button.addEventListener("click", () => {
                if (state.workingDays.has(option.value)) {
                    if (state.workingDays.size === 1) {
                        showMessage("At least one working day must remain selected.", "error");
                        return;
                    }
                    state.workingDays.delete(option.value);
                    button.classList.remove("active");
                } else {
                    state.workingDays.add(option.value);
                    button.classList.add("active");
                }
                clearMessage();
                updateSetupSummary();
                refreshTimeSlotSelectors();
            });
            dayPicker.appendChild(button);
        });
    };

    const requirementKey = (className, course) => `${className}__${course}`;

    const classNamesFromRequirements = () => {
        const names = new Set();
        state.requirements.forEach((req) => names.add(req.className));
        return Array.from(names).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    };

    const refreshRequirementFilterOptions = () => {
        const current = requirementsFilter.value || "ALL";
        requirementsFilter.innerHTML = "";
        const allOption = document.createElement("option");
        allOption.value = "ALL";
        allOption.textContent = "All classes";
        requirementsFilter.appendChild(allOption);

        classNamesFromRequirements().forEach((className) => {
            const option = document.createElement("option");
            option.value = className;
            option.textContent = className;
            requirementsFilter.appendChild(option);
        });

        if ([...requirementsFilter.options].some((option) => option.value === current)) {
            requirementsFilter.value = current;
        } else {
            requirementsFilter.value = "ALL";
        }
    };

    const renderRequirementsTable = () => {
        requirementsBody.innerHTML = "";
        if (!state.requirements.size) {
            const placeholderRow = document.createElement("tr");
            placeholderRow.className = "empty-row";
            const cell = document.createElement("td");
            cell.colSpan = 5;
            cell.textContent = "Assign courses and grades to teachers to generate requirements.";
            placeholderRow.appendChild(cell);
            requirementsBody.appendChild(placeholderRow);
            return;
        }

        const filterValue = requirementsFilter.value || "ALL";
        const entries = Array.from(state.requirements.values()).filter(
            (req) => filterValue === "ALL" || req.className === filterValue,
        );

        entries.sort((a, b) => {
            if (a.className.toLowerCase() === b.className.toLowerCase()) {
                return a.course.toLowerCase().localeCompare(b.course.toLowerCase());
            }
            return a.className.toLowerCase().localeCompare(b.className.toLowerCase());
        });

        entries.forEach((entry) => {
            const row = document.createElement("tr");

            const classCell = document.createElement("td");
            classCell.textContent = entry.className;
            row.appendChild(classCell);

            const courseCell = document.createElement("td");
            courseCell.textContent = entry.course;
            row.appendChild(courseCell);

            const weeklyCell = document.createElement("td");
            const weeklyInput = document.createElement("input");
            weeklyInput.type = "number";
            weeklyInput.min = "1";
            weeklyInput.value = String(entry.periods);
            weeklyInput.addEventListener("change", () => {
                const value = parseInt(weeklyInput.value, 10);
                entry.periods = Number.isNaN(value) || value <= 0 ? 1 : value;
                weeklyInput.value = String(entry.periods);
            });
            weeklyCell.appendChild(weeklyInput);
            row.appendChild(weeklyCell);

            const heavyCell = document.createElement("td");
            heavyCell.className = "toggle-col";
            const heavyBtn = document.createElement("button");
            heavyBtn.type = "button";
            heavyBtn.className = entry.heavy ? "toggle-button active" : "toggle-button";
            heavyBtn.textContent = entry.heavy ? "On" : "Off";
            heavyBtn.addEventListener("click", () => {
                entry.heavy = !entry.heavy;
                heavyBtn.classList.toggle("active", entry.heavy);
                heavyBtn.textContent = entry.heavy ? "On" : "Off";
            });
            heavyCell.appendChild(heavyBtn);
            row.appendChild(heavyCell);

            const doubleCell = document.createElement("td");
            doubleCell.className = "toggle-col";
            const doubleBtn = document.createElement("button");
            doubleBtn.type = "button";
            doubleBtn.className = entry.allowDouble ? "toggle-button active" : "toggle-button";
            doubleBtn.textContent = entry.allowDouble ? "On" : "Off";
            doubleBtn.addEventListener("click", () => {
                entry.allowDouble = !entry.allowDouble;
                doubleBtn.classList.toggle("active", entry.allowDouble);
                doubleBtn.textContent = entry.allowDouble ? "On" : "Off";
            });
            doubleCell.appendChild(doubleBtn);
            row.appendChild(doubleCell);

            requirementsBody.appendChild(row);
        });
    };

    const slotLabel = (slot, index) => slot.label || `Slot ${index + 1}`;

    const nextStartGuess = () => {
        if (!state.timeSlots.length) {
            return "08:00";
        }
        const lastSlot = state.timeSlots[state.timeSlots.length - 1];
        if (!lastSlot.start) {
            return "";
        }
        return addMinutes(lastSlot.start, getDurationValue(lastSlot.duration));
    };

    const renderTimeSlotsEditor = () => {
        if (!timeSlotsEditor) {
            return;
        }
        timeSlotsEditor.innerHTML = "";
        if (!state.timeSlots.length) {
            const empty = document.createElement("div");
            empty.className = "empty-row";
            empty.textContent = "Add at least one time slot.";
            timeSlotsEditor.appendChild(empty);
            return;
        }

        const table = document.createElement("table");
        table.className = "time-slots-table";
        const thead = document.createElement("thead");
        const headRow = document.createElement("tr");
        ["#", "Label", "Start", "Duration (mins)", "Type", ""].forEach((label) => {
            const th = document.createElement("th");
            th.textContent = label;
            headRow.appendChild(th);
        });
        thead.appendChild(headRow);
        const tbody = document.createElement("tbody");

        state.timeSlots.forEach((slot, index) => {
            const tr = document.createElement("tr");

            const orderCell = document.createElement("td");
            orderCell.textContent = index + 1;
            tr.appendChild(orderCell);

            const labelCell = document.createElement("td");
            const labelInput = document.createElement("input");
            labelInput.type = "text";
            labelInput.className = "slot-input";
            labelInput.placeholder = `Slot ${index + 1}`;
            labelInput.value = slot.label || "";
            labelInput.addEventListener("input", () => {
                slot.label = labelInput.value;
                updateSetupSummary();
                refreshTimeSlotSelectors();
            });
            labelCell.appendChild(labelInput);
            tr.appendChild(labelCell);

            const startCell = document.createElement("td");
            const startInput = document.createElement("input");
            startInput.type = "time";
            startInput.className = "slot-input";
            startInput.value = slot.start || "";
            startInput.addEventListener("change", () => {
                slot.start = startInput.value;
                applySlotChanges(index);
            });
            startCell.appendChild(startInput);
            if (slot.start) {
                const hint = document.createElement("span");
                hint.className = "slot-end-hint";
                hint.textContent = `-> ${addMinutes(slot.start, getDurationValue(slot.duration))}`;
                startCell.appendChild(hint);
            }
            tr.appendChild(startCell);

            const durationCell = document.createElement("td");
            const durationInput = document.createElement("input");
            durationInput.type = "number";
            durationInput.min = "1";
            durationInput.className = "slot-input";
            durationInput.value = String(slot.duration || DEFAULT_SLOT_DURATION);
            durationInput.addEventListener("change", () => {
                const value = parseInt(durationInput.value, 10);
                slot.duration = Number.isNaN(value) || value <= 0 ? DEFAULT_SLOT_DURATION : value;
                durationInput.value = String(slot.duration);
                applySlotChanges(index);
            });
            durationCell.appendChild(durationInput);
            tr.appendChild(durationCell);

            const typeCell = document.createElement("td");
            const typeSelect = document.createElement("select");
            typeSelect.className = "slot-select";
            [
                { value: "class", label: "Class" },
                { value: "break", label: "Break" },
            ].forEach((optionData) => {
                const option = document.createElement("option");
                option.value = optionData.value;
                option.textContent = optionData.label;
                if (slot.type === optionData.value) {
                    option.selected = true;
                }
                typeSelect.appendChild(option);
            });
            typeSelect.addEventListener("change", () => {
                const newType = typeSelect.value;
                if (slot.type === "class" && newType === "break" && classSlotCount() === 1) {
                    showMessage("At least one class slot is required.", "error");
                    typeSelect.value = "class";
                    return;
                }
                slot.type = newType;
                applySlotChanges(index);
            });
            typeCell.appendChild(typeSelect);
            tr.appendChild(typeCell);

            const actionsCell = document.createElement("td");
            actionsCell.className = "slot-controls";

            const moveUp = document.createElement("button");
            moveUp.type = "button";
            moveUp.className = "secondary-btn small";
            moveUp.textContent = "↑";
            moveUp.disabled = index === 0;
            moveUp.addEventListener("click", () => {
                if (index === 0) {
                    return;
                }
                [state.timeSlots[index - 1], state.timeSlots[index]] = [state.timeSlots[index], state.timeSlots[index - 1]];
                applySlotChanges(Math.max(0, index - 1), true);
            });
            actionsCell.appendChild(moveUp);

            const moveDown = document.createElement("button");
            moveDown.type = "button";
            moveDown.className = "secondary-btn small";
            moveDown.textContent = "↓";
            moveDown.disabled = index === state.timeSlots.length - 1;
            moveDown.addEventListener("click", () => {
                if (index === state.timeSlots.length - 1) {
                    return;
                }
                [state.timeSlots[index + 1], state.timeSlots[index]] = [state.timeSlots[index], state.timeSlots[index + 1]];
                applySlotChanges(Math.max(0, index), true);
            });
            actionsCell.appendChild(moveDown);

            const removeBtn = document.createElement("button");
            removeBtn.type = "button";
            removeBtn.className = "danger-btn";
            removeBtn.textContent = "Remove";
            removeBtn.disabled =
                state.timeSlots.length === 1 || (slot.type === "class" && classSlotCount() === 1);
            removeBtn.addEventListener("click", () => {
                if (state.timeSlots.length === 1) {
                    showMessage("At least one time slot is required.", "error");
                    return;
                }
                if (slot.type === "class" && classSlotCount() === 1) {
                    showMessage("At least one class slot is required.", "error");
                    return;
                }
                state.timeSlots.splice(index, 1);
                applySlotChanges(Math.max(0, index - 1), true);
            });
            actionsCell.appendChild(removeBtn);

            tr.appendChild(actionsCell);
            tbody.appendChild(tr);
        });

        table.appendChild(thead);
        table.appendChild(tbody);
        timeSlotsEditor.appendChild(table);
    };

    if (addClassSlotBtn) {
        addClassSlotBtn.addEventListener("click", () => {
            state.timeSlots.push({
                id: nextSlotId(),
                label: `Slot ${state.timeSlots.length + 1}`,
                start: nextStartGuess(),
                duration: DEFAULT_SLOT_DURATION,
                type: "class",
            });
            applySlotChanges(state.timeSlots.length - 1, true);
        });
    }

    if (addBreakSlotBtn) {
        addBreakSlotBtn.addEventListener("click", () => {
            state.timeSlots.push({
                id: nextSlotId(),
                label: `Break ${state.timeSlots.filter((slot) => slot.type === "break").length + 1}`,
                start: nextStartGuess(),
                duration: 15,
                type: "break",
            });
            applySlotChanges(state.timeSlots.length - 1, true);
        });
    }

    const syncRequirementsFromTeachers = () => {
        const combosInUse = new Set();

        savedTeachers.forEach((teacher) => {
            teacher.grades.forEach((grade) => {
                teacher.courses.forEach((course) => {
                    const key = requirementKey(grade, course);
                    combosInUse.add(key);
                    if (!state.requirements.has(key)) {
                        state.requirements.set(key, {
                            className: grade,
                            course,
                            periods: teacher.weekly_classes || 5,
                            heavy: false,
                            allowDouble: false,
                        });
                    }
                });
            });
        });

        Array.from(state.requirements.keys()).forEach((key) => {
            if (!combosInUse.has(key)) {
                state.requirements.delete(key);
            }
        });

        refreshRequirementFilterOptions();
        renderRequirementsTable();
    };

    const createTag = (text) => {
        const span = document.createElement("span");
        span.textContent = text;
        return span;
    };

    const renderSavedTeachers = () => {
        savedTeachersContainer.innerHTML = "";
        if (!savedTeachers.length) {
            const placeholder = document.createElement("div");
            placeholder.className = "empty-row";
            const text = document.createElement("span");
            text.textContent = "No teachers saved yet.";
            placeholder.appendChild(text);
            savedTeachersContainer.appendChild(placeholder);
            return;
        }

        savedTeachers.forEach((teacher, index) => {
            const card = document.createElement("div");
            card.className = "saved-teacher-card";

            const info = document.createElement("div");
            info.className = "saved-teacher-info";
            info.innerHTML = `
            <strong>${teacher.name}</strong>
            <div class="saved-teacher-tags">
                ${teacher.grades.map((g) => `<span>Grade ${g}</span>`).join("")}
                ${teacher.courses.map((c) => `<span>${c}</span>`).join("")}
            </div>
            <span class="summary-slot-meta">Weekly classes: ${teacher.weekly_classes}</span>
        `;
            card.appendChild(info);

            const deleteBtn = document.createElement("button");
            deleteBtn.type = "button";
            deleteBtn.className = "danger-btn small";
            deleteBtn.textContent = "Remove";
            deleteBtn.addEventListener("click", () => {
                savedTeachers.splice(index, 1);
                renderSavedTeachers();
                syncRequirementsFromTeachers();
            });
            card.appendChild(deleteBtn);

            savedTeachersContainer.appendChild(card);
        });
    };

    const buildTeacherForm = () => {
        const root = document.createElement("div");
        root.className = "teacher-card";

        const header = document.createElement("div");
        header.className = "teacher-header";
        const nameInput = document.createElement("input");
        nameInput.type = "text";
        nameInput.placeholder = "Teacher name";
        header.appendChild(nameInput);

        const grid = document.createElement("div");
        grid.className = "teacher-grid";



        const coursesBlock = document.createElement("div");
        coursesBlock.className = "teacher-block";
        const coursesLabel = document.createElement("span");
        coursesLabel.className = "field-label";
        coursesLabel.textContent = "Courses";
        const coursesContainer = document.createElement("div");
        coursesContainer.className = "chip-group";
        const addCourseButton = document.createElement("button");
        addCourseButton.type = "button";
        addCourseButton.className = "secondary-btn small";
        addCourseButton.textContent = "+ Add course";
        addCourseButton.addEventListener("click", () => {
            const newCourse = (prompt("Course name") || "").trim();
            if (!newCourse) {
                return;
            }
            if (state.courses.some((course) => course.toLowerCase() === newCourse.toLowerCase())) {
                showMessage("Course already exists.", "error");
                return;
            }
            state.courses.push(newCourse);
            state.courses.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
            form.renderCourseChips();
            showMessage(`Added course "${newCourse}".`, "success");
        });
        coursesBlock.appendChild(coursesLabel);
        coursesBlock.appendChild(coursesContainer);
        coursesBlock.appendChild(addCourseButton);

        const gradesBlock = document.createElement("div");
        gradesBlock.className = "teacher-block";
        const gradesLabel = document.createElement("span");
        gradesLabel.className = "field-label";
        gradesLabel.textContent = "Grades";
        const gradesContainer = document.createElement("div");
        gradesContainer.className = "chip-group";
        const addGradeButton = document.createElement("button");
        addGradeButton.type = "button";
        addGradeButton.className = "secondary-btn small";
        addGradeButton.textContent = "+ Add grade";
        addGradeButton.addEventListener("click", () => {
            const newGrade = (prompt("Grade name") || "").trim();
            if (!newGrade) {
                return;
            }
            if (state.grades.some((grade) => grade.toLowerCase() === newGrade.toLowerCase())) {
                showMessage("Grade already exists.", "error");
                return;
            }
            state.grades.push(newGrade);
            state.grades.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
            form.renderGradeChips();
            showMessage(`Added grade "${newGrade}".`, "success");
        });
        gradesBlock.appendChild(gradesLabel);
        gradesBlock.appendChild(gradesContainer);
        gradesBlock.appendChild(addGradeButton);

        const limitBlock = document.createElement("div");
        limitBlock.className = "teacher-block";
        const limitLabel = document.createElement("span");
        limitLabel.className = "field-label";
        limitLabel.textContent = "Weekly classes per subject";
        const weeklyClassesInput = document.createElement("input");
        weeklyClassesInput.type = "number";
        weeklyClassesInput.className = "input-control";
        weeklyClassesInput.value = "5";
        weeklyClassesInput.min = "1";
        limitBlock.appendChild(limitLabel);
        limitBlock.appendChild(weeklyClassesInput);

        const preferredBlock = document.createElement("div");
        preferredBlock.className = "teacher-block";
        const preferredLabel = document.createElement("span");
        preferredLabel.className = "field-label";
        preferredLabel.textContent = "Preferred slots";
        const preferredGrid = document.createElement("div");
        preferredGrid.className = "slot-grid";
        preferredBlock.appendChild(preferredLabel);
        preferredBlock.appendChild(preferredGrid);

        const forbiddenBlock = document.createElement("div");
        forbiddenBlock.className = "teacher-block";
        const forbiddenLabel = document.createElement("span");
        forbiddenLabel.className = "field-label";
        forbiddenLabel.textContent = "Forbidden slots";
        const forbiddenGrid = document.createElement("div");
        forbiddenGrid.className = "slot-grid";
        forbiddenBlock.appendChild(forbiddenLabel);
        forbiddenBlock.appendChild(forbiddenGrid);

        grid.appendChild(coursesBlock);
        grid.appendChild(gradesBlock);
        grid.appendChild(limitBlock);
        grid.appendChild(preferredBlock);
        grid.appendChild(forbiddenBlock);

        const actions = document.createElement("div");
        actions.className = "form-actions";
        const saveButton = document.createElement("button");
        saveButton.type = "button";
        saveButton.className = "primary-btn";
        saveButton.textContent = "Save teacher";
        saveButton.addEventListener("click", () => saveTeacher());
        const clearButton = document.createElement("button");
        clearButton.type = "button";
        clearButton.className = "secondary-btn";
        clearButton.textContent = "Clear";
        clearButton.addEventListener("click", () => form.reset());
        actions.appendChild(saveButton);
        actions.appendChild(clearButton);

        root.appendChild(header);
        root.appendChild(grid);
        root.appendChild(actions);

        const form = {
            root,
            nameInput,
            weeklyClassesInput,
            selectedCourses: new Set(),
            selectedGrades: new Set(),
            preferredSlots: new Set(),
            forbiddenSlots: new Set(),
            renderCourseChips() {
                coursesContainer.innerHTML = "";
                if (!state.courses.length) {
                    const placeholder = document.createElement("span");
                    placeholder.className = "chip-placeholder";
                    placeholder.textContent = "Add courses to begin.";
                    coursesContainer.appendChild(placeholder);
                    return;
                }

                state.courses.forEach((course) => {
                    const button = document.createElement("button");
                    button.type = "button";
                    button.className = form.selectedCourses.has(course) ? "chip-option active" : "chip-option";
                    button.textContent = course;
                    button.addEventListener("click", () => {
                        if (form.selectedCourses.has(course)) {
                            form.selectedCourses.delete(course);
                        } else {
                            form.selectedCourses.add(course);
                        }
                        form.renderCourseChips();
                    });
                    coursesContainer.appendChild(button);
                });
            },
            renderGradeChips() {
                gradesContainer.innerHTML = "";
                if (!state.grades.length) {
                    const placeholder = document.createElement("span");
                    placeholder.className = "chip-placeholder";
                    placeholder.textContent = "Add grades to begin.";
                    gradesContainer.appendChild(placeholder);
                    return;
                }

                state.grades.forEach((grade) => {
                    const button = document.createElement("button");
                    button.type = "button";
                    button.className = form.selectedGrades.has(grade) ? "chip-option active" : "chip-option";
                    button.textContent = grade;
                    button.addEventListener("click", () => {
                        if (form.selectedGrades.has(grade)) {
                            form.selectedGrades.delete(grade);
                        } else {
                            form.selectedGrades.add(grade);
                        }
                        form.renderGradeChips();
                    });
                    gradesContainer.appendChild(button);
                });
            },
            refreshDailyLimit() {
                // No longer needed for weekly classes
            },
            renderSlotButtons() {
                const dayGroups = sortedWorkingDays().map((dayValue) => {
                    const dayLabel = dayOptions.find((option) => option.value === dayValue)?.label || dayValue;
                    const periods = classSlotEntries().map(({ slot, index }) => ({
                        value: `${dayValue}|${index}`,
                        label: slot.label || `Slot ${index + 1}`,
                        hint: slot.start ? `${slot.start}-${addMinutes(slot.start, slot.duration || DEFAULT_SLOT_DURATION)}` : "",
                    }));
                    return { dayLabel, periods };
                });

                const renderDayRows = (container, selectedSet, conflictSet) => {
                    container.innerHTML = "";
                    dayGroups.forEach(({ dayLabel, periods }) => {
                        const row = document.createElement("div");
                        row.className = "slot-day";

                        const label = document.createElement("span");
                        label.className = "slot-day-label";
                        label.textContent = dayLabel;
                        row.appendChild(label);

                        const buttonsWrap = document.createElement("div");
                        buttonsWrap.className = "slot-day-buttons";
                        periods.forEach(({ value, label: periodLabel, hint }) => {
                            const button = document.createElement("button");
                            button.type = "button";
                            button.className = selectedSet.has(value) ? "slot-button active" : "slot-button";
                            button.textContent = periodLabel;
                            if (hint) {
                                button.title = hint;
                            }
                            button.addEventListener("click", () => {
                                if (selectedSet.has(value)) {
                                    selectedSet.delete(value);
                                } else {
                                    selectedSet.add(value);
                                    if (conflictSet && conflictSet.has(value)) {
                                        conflictSet.delete(value);
                                    }
                                }
                                form.renderSlotButtons();
                            });
                            buttonsWrap.appendChild(button);
                        });
                        row.appendChild(buttonsWrap);
                        container.appendChild(row);
                    });
                };

                renderDayRows(preferredGrid, form.preferredSlots, form.forbiddenSlots);
                renderDayRows(forbiddenGrid, form.forbiddenSlots, form.preferredSlots);
            },
            getData() {
                const name = (nameInput.value || "").trim();
                if (!name) {
                    throw new Error("Provide a name for every teacher.");
                }
                if (!form.selectedCourses.size) {
                    throw new Error(`Select at least one course for teacher "${name}".`);
                }
                if (!form.selectedGrades.size) {
                    throw new Error(`Select at least one grade for teacher "${name}".`);
                }
                const weeklyClasses = parseInt(weeklyClassesInput.value, 10);
                if (Number.isNaN(weeklyClasses) || weeklyClasses <= 0) {
                    throw new Error("Weekly classes must be a positive number.");
                }
                const forbiddenSet = new Set(form.forbiddenSlots);
                const preferredFiltered = Array.from(form.preferredSlots).filter((slot) => !forbiddenSet.has(slot));

                return {
                    name,
                    courses: Array.from(form.selectedCourses),
                    grades: Array.from(form.selectedGrades),
                    weekly_classes: weeklyClasses,
                    daily_limit: 100, // Relaxed constraint
                    preferred_slots: preferredFiltered,
                    forbidden_slots: Array.from(forbiddenSet),
                };
            },
            reset() {
                nameInput.value = "";
                form.selectedCourses.clear();
                form.selectedGrades.clear();
                form.preferredSlots.clear();
                form.forbiddenSlots.clear();
                form.renderCourseChips();
                form.renderGradeChips();
                weeklyClassesInput.value = "5";
                form.renderSlotButtons();
            },
        };

        return form;
    };

    const ensureTeacherForm = () => {
        if (!teacherForm) {
            teacherForm = buildTeacherForm();
            teachersContainer.appendChild(teacherForm.root);
            teacherForm.renderCourseChips();
            teacherForm.renderGradeChips();
            teacherForm.refreshDailyLimit();
            teacherForm.renderSlotButtons();
        }
        return teacherForm;
    };

    const saveTeacher = () => {
        try {
            const data = teacherForm.getData();
            savedTeachers.push(data);
            renderSavedTeachers();
            syncRequirementsFromTeachers();
            teacherForm.reset();
            showMessage(`Saved teacher "${data.name}".`, "success");
        } catch (error) {
            showMessage(error.message || "Unable to save teacher.", "error");
        }
    };

    const refreshDailyLimitOptions = () => {
        if (teacherForm) {
            teacherForm.refreshDailyLimit();
        }
    };

    const refreshTimeSlotSelectors = () => {
        if (teacherForm) {
            teacherForm.renderSlotButtons();
        }
    };

    applySlotChanges = (startIndex = 0, snapCurrent = false) => {
        if (!state.timeSlots.length) {
            return;
        }
        const normalizedIndex = Math.max(0, Math.min(startIndex, state.timeSlots.length - 1));
        if (snapCurrent && normalizedIndex > 0) {
            const previous = state.timeSlots[normalizedIndex - 1];
            if (previous.start && clockToMinutes(previous.start) !== null) {
                state.timeSlots[normalizedIndex].start = addMinutes(
                    previous.start,
                    getDurationValue(previous.duration),
                );
            }
        }
        propagateTimesFrom(normalizedIndex);
        updateMorningCount();
        refreshDailyLimitOptions();
        refreshTimeSlotSelectors();
        updateSetupSummary();
        renderTimeSlotsEditor();
    };

    const clearResults = () => {
        classResultsContainer.innerHTML = "";
        teacherResultsContainer.innerHTML = "";
    };

    const downloadSchedule = (entityType, entityName) => {
        if (!currentResultId) {
            showMessage("Generate a timetable before downloading.", "error");
            return;
        }
        const url = `/download/${currentResultId}/${entityType}/${encodeURIComponent(entityName)}`;
        window.open(url, "_blank");
    };

    const buildResultsGrid = (container, dataMap, downloadType, labelPrefix, periodLabelsList, slotTypes = []) => {
        container.innerHTML = "";
        Object.entries(dataMap).forEach(([name, timetable]) => {
            const card = document.createElement("div");
            card.className = "result-card";
            const header = document.createElement("div");
            header.className = "result-header";
            const title = document.createElement("h3");
            title.textContent = `${labelPrefix} ${name}`;
            const downloadBtn = document.createElement("button");
            downloadBtn.type = "button";
            downloadBtn.className = "secondary-btn";
            downloadBtn.textContent = "Download CSV";
            downloadBtn.addEventListener("click", () => downloadSchedule(downloadType, name));

            const pdfBtn = document.createElement("button");
            pdfBtn.type = "button";
            pdfBtn.className = "secondary-btn";
            pdfBtn.style.marginLeft = "0.5rem";
            pdfBtn.textContent = "Download PDF";
            pdfBtn.addEventListener("click", () => {
                if (!currentResultId) {
                    showMessage("Generate a timetable before downloading.", "error");
                    return;
                }
                const url = `/download/${currentResultId}/pdf/${downloadType}/${encodeURIComponent(name)}`;
                window.open(url, "_blank");
            });

            header.appendChild(title);
            header.appendChild(downloadBtn);
            header.appendChild(pdfBtn);

            const tableWrapper = document.createElement("div");
            tableWrapper.className = "result-table";
            const table = document.createElement("table");
            const thead = document.createElement("thead");
            const headRow = document.createElement("tr");
            const dayHeader = document.createElement("th");
            dayHeader.textContent = "Day";
            headRow.appendChild(dayHeader);
            periodLabelsList.forEach((period, index) => {
                const th = document.createElement("th");
                th.textContent = period;
                if (slotTypes[index] === "break") {
                    th.classList.add("break-col");
                }
                headRow.appendChild(th);
            });
            thead.appendChild(headRow);

            const tbody = document.createElement("tbody");
            timetable.forEach((dayEntry) => {
                const row = document.createElement("tr");
                const dayCell = document.createElement("td");
                dayCell.textContent = dayEntry.day;
                row.appendChild(dayCell);
                dayEntry.periods.forEach((value, index) => {
                    const cell = document.createElement("td");
                    cell.textContent = value;
                    if (slotTypes[index] === "break") {
                        cell.classList.add("break-cell");
                    } else if (typeof value === "string" && value.toLowerCase() === "free") {
                        cell.classList.add("free");
                    }
                    row.appendChild(cell);
                });
                tbody.appendChild(row);
            });

            table.appendChild(thead);
            table.appendChild(tbody);
            tableWrapper.appendChild(table);

            card.appendChild(header);
            card.appendChild(tableWrapper);
            container.appendChild(card);
        });
    };

    const renderResults = (payload) => {
        currentResultId = payload.result_id;
        const periods = payload.period_labels || periodLabels();
        const slotTypes = payload.slot_types || [];
        buildResultsGrid(classResultsContainer, payload.class_timetables, "class", "Grade", periods, slotTypes);
        buildResultsGrid(teacherResultsContainer, payload.teacher_timetables, "teacher", "Teacher", periods, slotTypes);
    };

    const gatherPayload = () => {
        const days = sortedWorkingDays();
        if (!days.length) {
            throw new Error("Select at least one working day.");
        }
        if (!savedTeachers.length) {
            throw new Error("Add at least one teacher.");
        }
        if (!state.requirements.size) {
            throw new Error("Assign at least one course requirement by saving a teacher with courses and grades.");
        }
        if (!classSlotEntries().length) {
            throw new Error("Configure at least one class slot.");
        }

        const serializedSlots = state.timeSlots.map((slot, index) => {
            const durationValue = parseInt(slot.duration, 10);
            if (Number.isNaN(durationValue) || durationValue <= 0) {
                throw new Error(`Slot "${slotLabel(slot, index)}" must have a positive duration.`);
            }
            let startValue = "";
            if (slot.start) {
                if (clockToMinutes(slot.start) === null) {
                    throw new Error(`Slot "${slotLabel(slot, index)}" must use HH:MM start time.`);
                }
                startValue = slot.start;
            }
            return {
                label: slot.label || `Slot ${index + 1}`,
                start_time: startValue || null,
                duration_minutes: durationValue,
                type: slot.type === "break" ? "break" : "class",
            };
        });

        const classesMap = new Map();
        state.requirements.forEach((req) => {
            if (!classesMap.has(req.className)) {
                classesMap.set(req.className, { name: req.className, requirements: [] });
            }
            classesMap.get(req.className).requirements.push({
                course: req.course,
                periods: req.periods,
                heavy: req.heavy,
                allow_double: req.allowDouble,
            });
        });

        return {
            days,
            periods_per_day: state.periodsPerDay,
            morning_periods: state.morningCount,
            time_slots: serializedSlots,
            classes: Array.from(classesMap.values()),
            teachers: savedTeachers.map((teacher) => ({
                name: teacher.name,
                courses: teacher.courses,
                grades: teacher.grades,
                daily_limit: teacher.daily_limit,
                preferred_slots: teacher.preferred_slots,
                forbidden_slots: teacher.forbidden_slots,
            })),
        };
    };

    const handleGenerate = async () => {
        clearMessage();
        setLoading(true);
        try {
            const payload = gatherPayload();
            const response = await fetch("/generate", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
            const data = await response.json();
            if (!response.ok || data.status !== "success") {
                const errorMessage = data.message || "Failed to generate a timetable.";
                throw new Error(errorMessage);
            }
            renderResults(data);
            currentResultData = data;
            if (saveBtn) saveBtn.classList.remove("hidden");
            showMessage("Timetable generated successfully.", "success");
        } catch (error) {
            clearResults();
            currentResultId = null;
            showMessage(error.message || "An unexpected error occurred.", "error");
        } finally {
            setLoading(false);
        }
    };

    const handleSave = async () => {
        if (!currentResultData) return;

        const title = prompt("Enter a title for this timetable:", `Timetable ${new Date().toLocaleString()}`);
        if (!title) return;

        try {
            const response = await fetch("/save", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    title: title,
                    result: currentResultData
                }),
            });
            const data = await response.json();
            if (data.status === "success") {
                showMessage("Timetable saved successfully!", "success");
                setTimeout(() => window.location.reload(), 1000); // Reload to show in list
            } else {
                throw new Error(data.message);
            }
        } catch (error) {
            showMessage(error.message || "Failed to save.", "error");
        }
    };

    window.deleteTimetable = async (id) => {
        if (!confirm("Are you sure you want to delete this timetable?")) return;
        try {
            const response = await fetch(`/delete/${id}`, { method: "POST" });
            const data = await response.json();
            if (data.status === "success") {
                const el = document.getElementById(`saved-${id}`);
                if (el) el.remove();
                showMessage("Timetable deleted.", "success");
            } else {
                throw new Error(data.message);
            }
        } catch (error) {
            showMessage(error.message || "Failed to delete.", "error");
        }
    };

    requirementsFilter.addEventListener("change", renderRequirementsTable);

    generateBtn.addEventListener("click", handleGenerate);
    if (saveBtn) saveBtn.addEventListener("click", handleSave);

    // Initialise UI
    initDayPicker();
    renderTimeSlotsEditor();
    requirementsFilter.value = "ALL";
    ensureTeacherForm();
    renderSavedTeachers();
    syncRequirementsFromTeachers();
    updateSetupSummary();
})();
