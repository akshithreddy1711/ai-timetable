document.addEventListener("DOMContentLoaded", () => {
    const gradeLevel = document.getElementById("currentGradeLevel").value;
    let teachers = []; // Loaded from DB
    let selectedTeacherIds = new Set();

    // State for Step 1 (Time Slots)
    let timeSlots = [
        { id: "s1", label: "Period 1", start: "09:00", end: "10:00", type: "class" },
        { id: "s2", label: "Period 2", start: "10:00", end: "11:00", type: "class" },
        { id: "b1", label: "Break", start: "11:00", end: "11:30", type: "break" },
        { id: "s3", label: "Period 3", start: "11:30", end: "12:30", type: "class" },
        { id: "s4", label: "Period 4", start: "12:30", end: "13:30", type: "class" }
    ];

    // Navigation
    const steps = ["step1", "step2", "step3", "step4"];
    let currentStep = 1;

    // Initial Render
    renderTimeSlots();

    document.querySelectorAll(".next-step-btn").forEach(btn => {
        btn.addEventListener("click", () => goToStep(currentStep + 1));
    });

    document.querySelectorAll(".prev-step-btn").forEach(btn => {
        btn.addEventListener("click", () => goToStep(currentStep - 1));
    });

    // Step 1: Slot Management
    const addClassBtn = document.getElementById("addClassSlotBtn");
    const addBreakBtn = document.getElementById("addBreakSlotBtn");

    if (addClassBtn) addClassBtn.addEventListener("click", () => addSlot("class"));
    if (addBreakBtn) addBreakBtn.addEventListener("click", () => addSlot("break"));

    // Helper: Add minutes to 24h time string
    function addMinutes(timeStr, mins) {
        let [h, m] = timeStr.split(":").map(Number);
        if (isNaN(h)) h = 9;
        if (isNaN(m)) m = 0;

        const date = new Date();
        date.setHours(h, m, 0, 0);
        date.setMinutes(date.getMinutes() + mins);

        const newH = date.getHours().toString().padStart(2, '0');
        const newM = date.getMinutes().toString().padStart(2, '0');
        return `${newH}:${newM}`;
    }

    function addSlot(type) {
        const id = Date.now().toString();
        const count = timeSlots.filter(s => s.type === 'class').length + 1;
        const label = type === 'break' ? "Break" : `Period ${count}`;

        let start = "09:00";
        let end = "10:00";

        if (timeSlots.length > 0) {
            const lastSlot = timeSlots[timeSlots.length - 1];
            start = lastSlot.end;
            // Default duration: 60 mins for class, 30 mins for break
            const duration = type === 'break' ? 30 : 60;
            end = addMinutes(start, duration);
        }

        timeSlots.push({ id, label, start, end, type });
        renderTimeSlots();
    }

    // Helper: Create a 3-column time picker (Hour, Min, AM/PM)
    function createTimePicker(value24h, onChange) {
        const container = document.createElement("div");
        container.style.display = "flex";
        container.style.gap = "0.25rem";
        container.style.alignItems = "center";

        // Parse 24h time
        let [h, m] = value24h.split(":").map(Number);
        if (isNaN(h)) h = 9;
        if (isNaN(m)) m = 0;

        let ampm = h >= 12 ? "PM" : "AM";
        let hour12 = h % 12;
        if (hour12 === 0) hour12 = 12;

        // Hour Select (1-12)
        const hourSelect = document.createElement("select");
        hourSelect.className = "input-control time-part";
        hourSelect.style.padding = "0.25rem";
        for (let i = 1; i <= 12; i++) {
            const opt = document.createElement("option");
            opt.value = i;
            opt.textContent = i.toString().padStart(2, '0');
            if (i === hour12) opt.selected = true;
            hourSelect.appendChild(opt);
        }

        // Separator
        const sep1 = document.createElement("span");
        sep1.textContent = ":";
        sep1.style.color = "var(--muted)";

        // Minute Select (00-59)
        const minSelect = document.createElement("select");
        minSelect.className = "input-control time-part";
        minSelect.style.padding = "0.25rem";
        for (let i = 0; i < 60; i++) {
            const opt = document.createElement("option");
            opt.value = i;
            opt.textContent = i.toString().padStart(2, '0');
            if (i === m) opt.selected = true;
            minSelect.appendChild(opt);
        }

        // AM/PM Select
        const ampmSelect = document.createElement("select");
        ampmSelect.className = "input-control time-part";
        ampmSelect.style.padding = "0.25rem";
        ["AM", "PM"].forEach(val => {
            const opt = document.createElement("option");
            opt.value = val;
            opt.textContent = val;
            if (val === ampm) opt.selected = true;
            ampmSelect.appendChild(opt);
        });

        // Update Logic
        const updateTime = () => {
            let hVal = parseInt(hourSelect.value);
            let mVal = parseInt(minSelect.value);
            let ampmVal = ampmSelect.value;

            if (ampmVal === "PM" && hVal !== 12) hVal += 12;
            if (ampmVal === "AM" && hVal === 12) hVal = 0;

            const hStr = hVal.toString().padStart(2, '0');
            const mStr = mVal.toString().padStart(2, '0');
            onChange(`${hStr}:${mStr}`);
        };

        hourSelect.addEventListener("change", updateTime);
        minSelect.addEventListener("change", updateTime);
        ampmSelect.addEventListener("change", updateTime);

        container.appendChild(hourSelect);
        container.appendChild(sep1);
        container.appendChild(minSelect);
        container.appendChild(ampmSelect);

        return container;
    }

    function renderTimeSlots() {
        const container = document.getElementById("timeSlotsContainer");
        if (!container) return;
        container.innerHTML = "";

        // Table Structure
        const table = document.createElement("table");
        table.className = "data-table";
        table.style.width = "100%";
        table.style.marginBottom = "1rem";

        const thead = document.createElement("thead");
        thead.innerHTML = `
            <tr>
                <th style="width: 15%;">Type</th>
                <th style="width: 21%;">Label</th>
                <th style="width: 27%;">Start</th>
                <th style="width: 27%;">End</th>
                <th style="width: 10%;">Actions</th>
            </tr>
        `;
        table.appendChild(thead);

        const tbody = document.createElement("tbody");

        timeSlots.forEach((slot, index) => {
            const tr = document.createElement("tr");

            // Type Select
            const typeTd = document.createElement("td");
            const typeSelect = document.createElement("select");
            typeSelect.className = "input-control";
            typeSelect.style.width = "100%";
            typeSelect.innerHTML = `
                <option value="class" ${slot.type === 'class' ? 'selected' : ''}>Class</option>
                <option value="break" ${slot.type === 'break' ? 'selected' : ''}>Break</option>
            `;
            typeSelect.addEventListener("change", (e) => {
                slot.type = e.target.value;
                renderTimeSlots();
            });
            typeTd.appendChild(typeSelect);

            // Label Input
            const labelTd = document.createElement("td");
            const labelInput = document.createElement("input");
            labelInput.type = "text";
            labelInput.className = "input-control";
            labelInput.style.width = "100%";
            labelInput.value = slot.label;
            labelInput.addEventListener("change", (e) => slot.label = e.target.value);
            labelTd.appendChild(labelInput);

            // Start Time Picker
            const startTd = document.createElement("td");
            startTd.appendChild(createTimePicker(slot.start, (newVal) => {
                slot.start = newVal;
            }));

            // End Time Picker
            const endTd = document.createElement("td");
            endTd.appendChild(createTimePicker(slot.end, (newVal) => {
                slot.end = newVal;
                // Sync next slot start time
                if (index < timeSlots.length - 1) {
                    timeSlots[index + 1].start = newVal;
                    renderTimeSlots(); // Re-render to show updated start time for next slot
                }
            }));

            // Actions
            const actionTd = document.createElement("td");
            const removeBtn = document.createElement("button");
            removeBtn.className = "danger-btn small";
            removeBtn.textContent = "Remove";
            removeBtn.addEventListener("click", () => {
                timeSlots.splice(index, 1);
                renderTimeSlots();
            });
            actionTd.appendChild(removeBtn);

            tr.appendChild(typeTd);
            tr.appendChild(labelTd);
            tr.appendChild(startTd);
            tr.appendChild(endTd);
            tr.appendChild(actionTd);
            tbody.appendChild(tr);
        });

        table.appendChild(tbody);
        container.appendChild(table);
    }

    function goToStep(step) {
        if (step < 1 || step > 4) return;

        // Validation before moving
        if (step === 3 && currentStep === 2) {
            if (selectedTeacherIds.size === 0) {
                alert("Please select at least one teacher.");
                return;
            }
            renderCourseBuilder();
        }

        document.querySelector(`.step[data-step="${currentStep}"]`).classList.remove("active");
        document.getElementById(`step${currentStep}`).classList.add("hidden");

        currentStep = step;

        document.querySelector(`.step[data-step="${currentStep}"]`).classList.add("active");
        document.getElementById(`step${currentStep}`).classList.remove("hidden");

        if (step === 2 && teachers.length === 0) {
            loadTeachers();
        }
    }

    // Step 2: Load & Select Teachers
    async function loadTeachers() {
        const container = document.getElementById("loadingTeachers");
        const tableBody = document.querySelector("#teacherSelectionTable tbody");

        container.classList.remove("hidden");
        tableBody.innerHTML = "";

        try {
            const res = await fetch("/api/teachers");
            teachers = await res.json();
            renderTeacherSelection();
        } catch (err) {
            container.innerHTML = '<div class="error">Failed to load teachers.</div>';
        } finally {
            container.classList.add("hidden");
        }
    }

    function renderTeacherSelection() {
        const tableBody = document.querySelector("#teacherSelectionTable tbody");
        tableBody.innerHTML = "";

        if (teachers.length === 0) {
            tableBody.innerHTML = `<tr><td colspan="4">No teachers found in database.</td></tr>`;
            return;
        }

        teachers.forEach(t => {
            const teachesGrade = t.grades.includes(gradeLevel) || t.grades.includes(parseInt(gradeLevel));

            const tr = document.createElement("tr");
            tr.innerHTML = `
                <td><input type="checkbox" class="teacher-checkbox" value="${t.id}" ${teachesGrade ? 'checked' : ''}></td>
                <td>${t.name}</td>
                <td>${t.email || '-'}</td>
            `;

            const checkbox = tr.querySelector(".teacher-checkbox");
            if (teachesGrade) selectedTeacherIds.add(t.id);

            checkbox.addEventListener("change", (e) => {
                if (e.target.checked) selectedTeacherIds.add(t.id);
                else selectedTeacherIds.delete(t.id);
            });

            tableBody.appendChild(tr);
        });
    }

    // Step 3: Course Builder (Dynamic Requirements)
    function renderCourseBuilder() {
        const container = document.getElementById("courseBuilderContainer");
        if (!container) {
            const step3Panel = document.querySelector("#step3 .panel");
            const newContainer = document.createElement("div");
            newContainer.id = "courseBuilderContainer";
            step3Panel.insertBefore(newContainer, step3Panel.querySelector(".form-actions"));

            const oldTable = document.querySelector("#requirementsTable");
            if (oldTable && oldTable.parentElement) oldTable.parentElement.remove();
        } else {
            container.innerHTML = "";
        }

        const selectedTeachers = teachers.filter(t => selectedTeacherIds.has(t.id));

        selectedTeachers.forEach(t => {
            const card = document.createElement("div");
            card.className = "teacher-course-card panel";
            card.dataset.teacherId = t.id;

            card.innerHTML = `
                <div class="card-header" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem;">
                    <h3>${t.name}</h3>
                    <button class="secondary-btn small add-course-btn">+ Add Course</button>
                </div>
                <div class="courses-list"></div>
            `;

            const list = card.querySelector(".courses-list");
            const addBtn = card.querySelector(".add-course-btn");

            addCourseRow(list);

            addBtn.addEventListener("click", () => addCourseRow(list));
            container.appendChild(card);
        });
    }

    function addCourseRow(container) {
        const row = document.createElement("div");
        row.className = "course-row";

        row.innerHTML = `
            <div style="flex: 2;">
                <label>Subject</label>
                <input type="text" class="input-control subject-input" placeholder="e.g. Math" required>
            </div>
            <div style="width: 100px;">
                <label>Periods/Week</label>
                <input type="number" class="input-control periods-input" value="5" min="1">
            </div>
            <button class="danger-btn small remove-row-btn" style="align-self: flex-end; margin-bottom: 2px;">Remove</button>
        `;

        row.querySelector(".remove-row-btn").addEventListener("click", () => row.remove());
        container.appendChild(row);
    }

    // Step 4: Generate
    document.getElementById("generateBtn").addEventListener("click", async () => {
        const btn = document.getElementById("generateBtn");
        btn.disabled = true;
        btn.textContent = "Generating...";

        const days = Array.from(document.querySelectorAll('input[name="days"]:checked')).map(cb => cb.value);

        // Construct Payload for Time Slots (Format: "HH:MM-HH:MM" or "Break")
        // Construct Payload for Time Slots (Format: "HH:MM-HH:MM" or "Break")
        const formattedTimeSlots = timeSlots.map(s => {
            // If label is empty, construct from time
            let label = s.label;
            if (!label || label.trim() === "") {
                if (s.type === 'break') label = "Break";
                else label = `${s.start}-${s.end}`;
            }

            // Calculate duration
            const [h1, m1] = s.start.split(":").map(Number);
            const [h2, m2] = s.end.split(":").map(Number);
            const startMins = h1 * 60 + m1;
            const endMins = h2 * 60 + m2;
            let duration = endMins - startMins;
            if (duration <= 0) duration = 60; // Fallback

            return {
                id: s.id,
                label: label,
                type: s.type,
                start_time: s.start,
                end_time: s.end,
                duration_minutes: duration
            };
        });

        const classConfig = {
            name: `Grade ${gradeLevel}`,
            requirements: {}
        };

        const teacherConfigs = [];
        const processedTeacherIds = new Set();

        const teacherCards = document.querySelectorAll(".teacher-course-card");
        teacherCards.forEach(card => {
            const teacherId = parseInt(card.dataset.teacherId);
            const teacherName = card.querySelector("h3").textContent;

            const rows = card.querySelectorAll(".course-row");
            let totalPeriods = 0;

            rows.forEach(row => {
                const subject = row.querySelector(".subject-input").value.trim();
                const periods = parseInt(row.querySelector(".periods-input").value);
                // Removed Heavy and Double checks

                if (subject && periods > 0) {
                    const key = `${subject} (${teacherName})`;
                    classConfig.requirements[key] = {
                        course: subject,
                        periods: periods,
                        heavy: false, // Default
                        allow_double: false, // Default
                        teacher: teacherName
                    };
                    totalPeriods += periods;
                }
            });

            if (totalPeriods > 0) {
                // Collect unique courses for this teacher
                const courses = [...new Set(Array.from(rows).map(r => r.querySelector(".subject-input").value.trim()).filter(s => s))];

                // Find teacher object to get constraints
                const teacherObj = teachers.find(t => t.id === teacherId);
                const constraints = teacherObj ? (teacherObj.constraints || {}) : {};

                teacherConfigs.push({
                    name: teacherName,
                    daily_limit: timeSlots.filter(s => s.type === 'class').length,
                    weekly_classes: totalPeriods,
                    courses: courses,
                    grades: [`Grade ${gradeLevel}`],
                    preferred_slots: constraints.preferred_slots || [],
                    forbidden_slots: constraints.forbidden_slots || []
                });
                processedTeacherIds.add(teacherId);
            }
        });

        if (teacherConfigs.length === 0) {
            alert("Please add at least one course.");
            btn.disabled = false;
            btn.textContent = "Generate Timetable";
            return;
        }

        const payload = {
            days,
            time_slots: formattedTimeSlots,
            classes: [{
                ...classConfig,
                requirements: Object.values(classConfig.requirements)
            }],
            teachers: teacherConfigs,
            grade_level: gradeLevel
        };

        try {
            const res = await fetch("/generate", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });

            const data = await res.json();
            if (data.status === "success") {
                renderTimetable(data);
                document.getElementById("resultsArea").classList.remove("hidden");

                const saveBtn = document.getElementById("saveTimetableBtn");
                // Clone to remove old event listeners
                const newSaveBtn = saveBtn.cloneNode(true);
                saveBtn.parentNode.replaceChild(newSaveBtn, saveBtn);

                newSaveBtn.onclick = () => saveTimetable(data);

                // Reset Download Button
                const downloadBtn = document.getElementById("downloadPdfBtn");
                downloadBtn.disabled = true;
                downloadBtn.textContent = "Save to Download PDF";
                downloadBtn.onclick = null;
            } else {
                alert("Generation failed: " + (data.message || "Unknown error"));
            }
        } catch (err) {
            console.error(err);
            alert("Error generating timetable");
        } finally {
            btn.disabled = false;
            btn.textContent = "Generate Timetable";
        }
    });

    function renderTimetable(data) {
        const grid = document.getElementById("timetableGrid");
        grid.innerHTML = "";

        if (!data.class_timetables) return;

        // Render Class Timetables
        for (const [className, schedule] of Object.entries(data.class_timetables)) {
            const card = document.createElement("div");
            card.className = "result-card";

            const header = document.createElement("div");
            header.className = "result-header";
            header.innerHTML = `<h3>${className}</h3>`;
            card.appendChild(header);

            const tableWrapper = document.createElement("div");
            tableWrapper.className = "result-table";

            const table = document.createElement("table");

            // Header Row
            const thead = document.createElement("thead");
            const headerRow = document.createElement("tr");
            headerRow.innerHTML = "<th>Day</th>";
            data.period_labels.forEach(label => {
                headerRow.innerHTML += `<th>${label}</th>`;
            });
            thead.appendChild(headerRow);
            table.appendChild(thead);

            // Body
            const tbody = document.createElement("tbody");
            schedule.forEach(dayRow => {
                const tr = document.createElement("tr");
                tr.innerHTML = `<td><strong>${dayRow.day}</strong></td>`;

                dayRow.periods.forEach((period, idx) => {
                    const isBreak = data.slot_types[idx] === "break";
                    const cellClass = isBreak ? "break-cell" : (period === "Free" ? "free" : "");
                    tr.innerHTML += `<td class="${cellClass}">${period}</td>`;
                });
                tbody.appendChild(tr);
            });
            table.appendChild(tbody);

            tableWrapper.appendChild(table);
            card.appendChild(tableWrapper);
            grid.appendChild(card);
        }
    }

    async function saveTimetable(resultData) {
        const title = `Grade ${gradeLevel} Schedule - ${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString()}`;
        try {
            const res = await fetch("/save", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ title, result: resultData })
            });

            const response = await res.json();

            if (res.ok) {
                alert("Saved successfully!");
                // Enable Download
                const downloadBtn = document.getElementById("downloadPdfBtn");
                downloadBtn.disabled = false;
                downloadBtn.textContent = "Download PDF";
                downloadBtn.onclick = () => {
                    // Assuming we want to download the class timetable for the current grade
                    // The entity name for class timetable is usually "Grade X"
                    const entityName = `Grade ${gradeLevel}`;
                    window.open(`/download/${response.id}/pdf/class/${entityName}`, '_blank');
                };
            } else {
                alert("Error saving: " + response.message);
            }
        } catch (err) {
            console.error(err);
            alert("Error saving timetable");
        }
    }
});
