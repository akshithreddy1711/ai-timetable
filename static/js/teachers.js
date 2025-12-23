document.addEventListener("DOMContentLoaded", () => {
    const tableBody = document.querySelector("#teachersTable tbody");
    const modal = document.getElementById("teacherModal");
    const form = document.getElementById("teacherForm");
    const addBtn = document.getElementById("addTeacherBtn");
    const cancelBtn = document.getElementById("cancelBtn");

    // Load initial data
    loadTeachers();

    // Event Listeners
    addBtn.addEventListener("click", () => openModal());
    cancelBtn.addEventListener("click", () => closeModal());

    form.addEventListener("submit", async (e) => {
        e.preventDefault();
        await saveTeacher();
    });

    async function loadTeachers() {
        try {
            const res = await fetch("/api/teachers");
            const data = await res.json();
            renderTable(data);
        } catch (err) {
            console.error("Failed to load teachers", err);
        }
    }

    function renderTable(teachers) {
        tableBody.innerHTML = "";
        if (teachers.length === 0) {
            tableBody.innerHTML = `<tr><td colspan="3" style="text-align:center; color:var(--muted);">No teachers found. Add one to get started.</td></tr>`;
            return;
        }

        teachers.forEach(teacher => {
            const tr = document.createElement("tr");
            tr.innerHTML = `
                <td>${teacher.name}</td>
                <td>${teacher.email || '-'}</td>
                <td>
                    <button class="secondary-btn small edit-btn" data-id="${teacher.id}">Edit</button>
                    <button class="danger-btn small delete-btn" data-id="${teacher.id}">Delete</button>
                </td>
            `;

            tr.querySelector(".edit-btn").addEventListener("click", () => openModal(teacher));
            tr.querySelector(".delete-btn").addEventListener("click", () => deleteTeacher(teacher.id));
            tableBody.appendChild(tr);
        });
    }

    // Grid Logic
    const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
    const PERIODS = 8; // Assuming 8 periods for now, can be dynamic later
    let currentConstraints = { preferred_slots: [], forbidden_slots: [] };

    function renderAvailabilityGrid(constraints = {}) {
        const grid = document.getElementById("availabilityGrid");
        grid.innerHTML = "";

        // Parse constraints
        const preferred = new Set(constraints.preferred_slots || []);
        const forbidden = new Set(constraints.forbidden_slots || []);

        // Create Header Row
        const headerRow = document.createElement("div");
        headerRow.className = "grid-row header";
        headerRow.innerHTML = `<div class="grid-cell label"></div>`; // Corner
        for (let p = 0; p < PERIODS; p++) {
            headerRow.innerHTML += `<div class="grid-cell label">P${p + 1}</div>`;
        }
        grid.appendChild(headerRow);

        // Create Day Rows
        DAYS.forEach((day, dayIdx) => {
            const row = document.createElement("div");
            row.className = "grid-row";

            // Day Label
            row.innerHTML = `<div class="grid-cell label">${day.substring(0, 3)}</div>`;

            for (let p = 0; p < PERIODS; p++) {
                const slotId = `${day}|${p}`; // Format: "Monday|0"
                const cell = document.createElement("div");
                cell.className = "grid-cell slot";
                cell.dataset.slot = slotId;

                // Set initial state
                if (preferred.has(slotId)) {
                    cell.classList.add("preferred");
                    cell.dataset.state = "1";
                } else if (forbidden.has(slotId)) {
                    cell.classList.add("forbidden");
                    cell.dataset.state = "-1";
                } else {
                    cell.dataset.state = "0";
                }

                // Click Handler
                cell.addEventListener("click", () => toggleSlotState(cell));
                row.appendChild(cell);
            }
            grid.appendChild(row);
        });
    }

    function toggleSlotState(cell) {
        let state = parseInt(cell.dataset.state);
        // Cycle: 0 (Neutral) -> 1 (Preferred) -> -1 (Forbidden) -> 0
        if (state === 0) state = 1;
        else if (state === 1) state = -1;
        else state = 0;

        cell.dataset.state = state;
        cell.className = "grid-cell slot"; // Reset classes

        if (state === 1) cell.classList.add("preferred");
        if (state === -1) cell.classList.add("forbidden");
    }

    function getGridConstraints() {
        const preferred = [];
        const forbidden = [];

        document.querySelectorAll(".grid-cell.slot").forEach(cell => {
            const state = parseInt(cell.dataset.state);
            const slotId = cell.dataset.slot;

            if (state === 1) preferred.push(slotId);
            if (state === -1) forbidden.push(slotId);
        });

        return { preferred_slots: preferred, forbidden_slots: forbidden };
    }

    async function saveTeacher() {
        const id = document.getElementById("teacherId").value;
        const name = document.getElementById("teacherName").value;
        const email = document.getElementById("teacherEmail").value;

        // Get constraints from grid
        const constraints = getGridConstraints();

        const payload = {
            name,
            email,
            weekly_classes: 5,
            subjects: [],
            grades: [],
            constraints: constraints // Send the grid data
        };

        const url = id ? `/api/teachers/${id}` : "/api/teachers";
        const method = id ? "PUT" : "POST";

        try {
            const res = await fetch(url, {
                method,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });

            if (res.ok) {
                closeModal();
                loadTeachers();
            } else {
                alert("Failed to save teacher");
            }
        } catch (err) {
            console.error(err);
            alert("Error saving teacher");
        }
    }

    async function deleteTeacher(id) {
        if (!confirm("Are you sure? This cannot be undone.")) return;

        try {
            const res = await fetch(`/api/teachers/${id}`, { method: "DELETE" });
            if (res.ok) {
                loadTeachers();
            } else {
                alert("Failed to delete teacher");
            }
        } catch (err) {
            console.error(err);
        }
    }

    function openModal(teacher = null) {
        document.getElementById("teacherId").value = teacher ? teacher.id : "";
        document.getElementById("teacherName").value = teacher ? teacher.name : "";
        document.getElementById("teacherEmail").value = teacher ? (teacher.email || "") : "";
        document.getElementById("modalTitle").textContent = teacher ? "Edit Teacher" : "Add Teacher";

        // Render grid with existing constraints or empty
        const constraints = teacher ? (teacher.constraints || {}) : {};
        renderAvailabilityGrid(constraints);

        modal.classList.remove("hidden");
    }

    function closeModal() {
        modal.classList.add("hidden");
        form.reset();
        document.getElementById("availabilityGrid").innerHTML = ""; // Clear grid
    }
});
