import csv
import io
import re
import uuid
import os
import json
from datetime import datetime
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Set, Tuple

from flask import (
    Flask,
    Response,
    abort,
    jsonify,
    render_template,
    request,
    redirect,
    url_for,
    flash
)
from flask_sqlalchemy import SQLAlchemy
from flask_login import (
    LoginManager,
    UserMixin,
    login_user,
    logout_user,
    login_required,
    current_user,
)
from werkzeug.security import generate_password_hash, check_password_hash
from xhtml2pdf import pisa

app = Flask(__name__)
app.config["SECRET_KEY"] = "dev-secret-key-change-this-in-prod"
app.config["SQLALCHEMY_DATABASE_URI"] = "sqlite:///timetable.db"
app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False

db = SQLAlchemy(app)
login_manager = LoginManager(app)
login_manager.login_view = "login"

# --- Models ---

class User(UserMixin, db.Model):
    id = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(80), unique=True, nullable=False)
    password_hash = db.Column(db.String(120), nullable=False)
    role = db.Column(db.String(20), nullable=False)  # 'admin', 'teacher', 'student'
    grade_level = db.Column(db.String(20), nullable=True) # For students

    def set_password(self, password):
        self.password_hash = generate_password_hash(password)

    def check_password(self, password):
        return check_password_hash(self.password_hash, password)

class Timetable(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    title = db.Column(db.String(120), nullable=False)
    data_json = db.Column(db.Text, nullable=False)
    created_at = db.Column(db.DateTime, default=datetime.utcnow)

class SchoolSettings(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    key = db.Column(db.String(50), unique=True, nullable=False)
    value = db.Column(db.String(200), nullable=True)

class Holiday(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    date = db.Column(db.Date, unique=True, nullable=False)
    name = db.Column(db.String(100), nullable=False)

class Teacher(db.Model):
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(100), nullable=False)
    email = db.Column(db.String(120), nullable=True) # Added email
    weekly_classes = db.Column(db.Integer, default=5)
    subjects_json = db.Column(db.Text, default="[]") # List of strings
    grades_json = db.Column(db.Text, default="[]")   # List of strings
    constraints_json = db.Column(db.Text, default="{}") # JSON for preferred/forbidden slots

@login_manager.user_loader
def load_user(user_id):
    return User.query.get(int(user_id))

def create_default_users():
    if not User.query.filter_by(username="admin").first():
        admin = User(username="admin", role="admin")
        admin.set_password("admin123")
        db.session.add(admin)
    
    if not User.query.filter_by(username="teacher").first():
        teacher = User(username="teacher", role="teacher")
        teacher.set_password("teacher123")
        db.session.add(teacher)

    if not User.query.filter_by(username="student").first():
        student = User(username="student", role="student")
        student.set_password("student123")
        db.session.add(student)
    
    db.session.commit()

# --- Domain Logic (Original) ---

@dataclass
class CourseRequirement:
    course: str
    periods: int
    heavy: bool
    allow_double: bool


@dataclass
class ClassConfig:
    name: str
    requirements: Dict[str, CourseRequirement]


@dataclass
class TeacherConfig:
    name: str
    courses: Set[str]
    grades: Set[str]
    daily_limit: int
    preferred_slots: Set[int] = field(default_factory=set)
    forbidden_slots: Set[int] = field(default_factory=set)


@dataclass
class TimeSlot:
    label: str
    start_time: Optional[str]
    duration_minutes: int
    is_break: bool = False


# In-memory store is replaced by Database for persistence, 
# but we keep a small cache for the current session if needed, 
# or just rely on the DB. For the 'generate' flow, we can still return the result directly.
# We will use the DB to store "Saved" results.

def sanitize_filename(raw_name: str) -> str:
    safe = re.sub(r"[^A-Za-z0-9_\-]+", "_", raw_name.strip())
    return safe or "timetable"


def slot_index(day_index: int, slot_index_within_day: int, slots_per_day: int) -> int:
    return day_index * slots_per_day + slot_index_within_day


def slot_to_day_period(slot: int, slots_per_day: int) -> Tuple[int, int]:
    day_idx = slot // slots_per_day
    period_idx = slot % slots_per_day
    return day_idx, period_idx


def parse_slot_value(slot_token: str, day_to_index: Dict[str, int], slots_per_day: int) -> int:
    if "|" not in slot_token:
        raise ValueError(f"Invalid slot token '{slot_token}'.")
    day_name, period_text = slot_token.split("|", 1)
    if day_name not in day_to_index:
        raise ValueError(f"Unknown day '{day_name}' in slot token '{slot_token}'.")
    try:
        period_index = int(period_text)
    except ValueError as exc:
        raise ValueError(f"Invalid period index '{period_text}' in slot token '{slot_token}'.") from exc
    if period_index < 0 or period_index >= slots_per_day:
        raise ValueError(f"Period index '{period_index}' out of range for slot token '{slot_token}'.")
    return slot_index(day_to_index[day_name], period_index, slots_per_day)


TIME_PATTERN = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d$")
DEFAULT_SLOT_DURATION = 45


def minutes_to_clock(total_minutes: int) -> str:
    total_minutes %= 24 * 60
    hours, minutes = divmod(total_minutes, 60)
    return f"{hours:02d}:{minutes:02d}"


def clock_to_minutes(value: str) -> int:
    hours, minutes = value.split(":")
    return int(hours) * 60 + int(minutes)


def add_minutes_to_time(start: str, duration: int) -> str:
    if not start:
        return ""
    return minutes_to_clock(clock_to_minutes(start) + duration)


def format_slot_label(slot: TimeSlot) -> str:
    label = slot.label or ("Break" if slot.is_break else "Slot")
    details: List[str] = []
    if slot.start_time:
        end_time = add_minutes_to_time(slot.start_time, slot.duration_minutes)
        details.append(f"{slot.start_time}-{end_time}")
    elif slot.duration_minutes:
        details.append(f"{slot.duration_minutes}m")
    if slot.is_break:
        details.append("Break")
    return f"{label} ({' | '.join(details)})" if details else label


def default_time_slots(count: int) -> List[TimeSlot]:
    slots: List[TimeSlot] = []
    start_minutes = 8 * 60
    for idx in range(count):
        slots.append(
            TimeSlot(
                label=f"P{idx + 1}",
                start_time=minutes_to_clock(start_minutes),
                duration_minutes=DEFAULT_SLOT_DURATION,
                is_break=False,
            )
        )
        start_minutes += DEFAULT_SLOT_DURATION
    return slots


def normalize_payload(payload: dict) -> Tuple[List[str], List[TimeSlot], int, List[ClassConfig], List[TeacherConfig]]:
    if not isinstance(payload, dict):
        raise ValueError("Request payload must be a JSON object.")

    days = payload.get("days") or []
    if not days:
        raise ValueError("Select at least one working day.")
    if len(set(days)) != len(days):
        raise ValueError("Working days contain duplicates.")

    time_slots_input = payload.get("time_slots")
    periods_per_day = payload.get("periods_per_day")

    if time_slots_input is None:
        if not isinstance(periods_per_day, int) or periods_per_day <= 0:
            raise ValueError("Number of periods per day must be a positive integer.")
        time_slots = default_time_slots(periods_per_day)
    else:
        time_slots = []
        if not isinstance(time_slots_input, list) or not time_slots_input:
            raise ValueError("Configure at least one time slot.")
        for idx, raw_slot in enumerate(time_slots_input, start=1):
            if not isinstance(raw_slot, dict):
                raise ValueError("Time slot definitions must be JSON objects.")
            label = (raw_slot.get("label") or "").strip() or f"Slot {idx}"
            start_text = (raw_slot.get("start_time") or "").strip()
            if start_text and not TIME_PATTERN.match(start_text):
                raise ValueError(f"Slot '{label}': start time must follow HH:MM format.")
            duration = raw_slot.get("duration_minutes")
            if not isinstance(duration, int) or duration <= 0:
                raise ValueError(f"Slot '{label}': duration must be a positive integer.")
            slot_type = (raw_slot.get("type") or "class").strip().lower()
            if slot_type not in {"class", "break"}:
                raise ValueError(f"Slot '{label}': type must be either 'class' or 'break'.")
            time_slots.append(
                TimeSlot(
                    label=label,
                    start_time=start_text or None,
                    duration_minutes=duration,
                    is_break=(slot_type == "break"),
                )
            )

    slots_per_day = len(time_slots)
    class_slots_per_day = sum(1 for slot in time_slots if not slot.is_break)
    if class_slots_per_day == 0:
        raise ValueError("Configure at least one class slot.")
    periods_per_day = class_slots_per_day

    morning_periods = payload.get("morning_periods")
    if morning_periods is None:
        morning_periods = min(3, periods_per_day)
    if not isinstance(morning_periods, int) or morning_periods <= 0:
        raise ValueError("Morning period count must be a positive integer.")
    if morning_periods > periods_per_day:
        raise ValueError("Morning block cannot exceed the number of class slots.")

    day_to_index = {day: idx for idx, day in enumerate(days)}

    classes_input = payload.get("classes") or []
    if not classes_input:
        raise ValueError("Add at least one class with course requirements.")

    teachers_input = payload.get("teachers") or []
    if not teachers_input:
        raise ValueError("Add at least one teacher.")

    class_configs: List[ClassConfig] = []
    for class_item in classes_input:
        name = (class_item.get("name") or "").strip()
        if not name:
            raise ValueError("Class name cannot be empty.")
        requirements_input = class_item.get("requirements") or []
        if not requirements_input:
            raise ValueError(f"Provide course requirements for class '{name}'.")

        requirements: Dict[str, CourseRequirement] = {}
        for req in requirements_input:
            course_name = (req.get("course") or req.get("subject") or "").strip()
            periods = req.get("periods")
            heavy = bool(req.get("heavy"))
            allow_double = bool(req.get("allow_double"))

            if not course_name:
                raise ValueError(f"Class '{name}': course name cannot be empty.")
            if course_name in requirements:
                raise ValueError(f"Class '{name}': course '{course_name}' listed multiple times.")
            if not isinstance(periods, int) or periods <= 0:
                raise ValueError(f"Class '{name}': course '{course_name}' must have a positive weekly load.")

            requirements[course_name] = CourseRequirement(
                course=course_name,
                periods=periods,
                heavy=heavy,
                allow_double=allow_double,
            )

        class_configs.append(ClassConfig(name=name, requirements=requirements))

    teacher_configs: List[TeacherConfig] = []
    courses_catalog: Set[str] = set()
    for class_config in class_configs:
        courses_catalog.update(class_config.requirements.keys())

    for teacher_item in teachers_input:
        name = (teacher_item.get("name") or "").strip()
        if not name:
            raise ValueError("Teacher name cannot be empty.")

        course_list = teacher_item.get("courses")
        if course_list is None:
            course_list = teacher_item.get("subjects")
        if not course_list:
            raise ValueError(f"Select at least one course for teacher '{name}'.")
        courses = {course.strip() for course in course_list if course.strip()}
        if not courses:
            raise ValueError(f"Select at least one course for teacher '{name}'.")

        grade_list = teacher_item.get("grades") or []
        if not grade_list:
            raise ValueError(f"Select at least one grade for teacher '{name}'.")
        grades = {grade.strip() for grade in grade_list if grade.strip()}
        if not grades:
            raise ValueError(f"Select at least one grade for teacher '{name}'.")

        daily_limit = teacher_item.get("daily_limit")
        if not isinstance(daily_limit, int) or daily_limit <= 0:
            raise ValueError(f"Teacher '{name}' must have a positive daily limit.")
        if daily_limit > periods_per_day:
            raise ValueError(f"Teacher '{name}': daily limit cannot exceed class slots per day.")

        preferred_tokens = teacher_item.get("preferred_slots") or []
        forbidden_tokens = teacher_item.get("forbidden_slots") or []
        preferred_slots = {
            parse_slot_value(token, day_to_index, slots_per_day) for token in preferred_tokens
        }
        forbidden_slots = {
            parse_slot_value(token, day_to_index, slots_per_day) for token in forbidden_tokens
        }

        # Remove conflicting preferences.
        preferred_slots.difference_update(forbidden_slots)

        teacher_configs.append(
            TeacherConfig(
                name=name,
                courses=courses,
                grades=grades,
                daily_limit=daily_limit,
                preferred_slots=preferred_slots,
                forbidden_slots=forbidden_slots,
            )
        )

    for course in courses_catalog:
        if not any(course in teacher.courses for teacher in teacher_configs):
            raise ValueError(f"No teacher assigned to course '{course}'.")

    return days, time_slots, morning_periods, class_configs, teacher_configs


def solve_timetable(
    days: List[str],
    time_slots: List[TimeSlot],
    morning_periods: int,
    classes: List[ClassConfig],
    teachers: List[TeacherConfig],
) -> Dict:
    if not time_slots:
        raise ValueError("Configure at least one time slot.")
    slots_per_day = len(time_slots)
    class_slot_indices = [idx for idx, slot in enumerate(time_slots) if not slot.is_break]
    if not class_slot_indices:
        raise ValueError("Configure at least one class slot.")
    class_slot_positions = {slot_idx: order for order, slot_idx in enumerate(class_slot_indices)}
    num_days = len(days)
    total_slots = num_days * slots_per_day

    period_labels = [format_slot_label(slot) for slot in time_slots]
    slot_types = ["break" if slot.is_break else "class" for slot in time_slots]

    course_teachers: Dict[str, List[TeacherConfig]] = {}
    for teacher in teachers:
        for course in teacher.courses:
            course_teachers.setdefault(course, []).append(teacher)

    class_schedule: Dict[str, Dict[int, Tuple[str, str]]] = {
        class_cfg.name: {} for class_cfg in classes
    }
    teacher_schedule: Dict[str, Dict[int, str]] = {teacher.name: {} for teacher in teachers}
    teacher_day_load: Dict[str, List[int]] = {
        teacher.name: [0 for _ in range(num_days)] for teacher in teachers
    }
    class_day_course_count: Dict[str, List[Dict[str, int]]] = {
        class_cfg.name: [dict() for _ in range(num_days)] for class_cfg in classes
    }
    class_day_heavy_count: Dict[str, List[int]] = {
        class_cfg.name: [0 for _ in range(num_days)] for class_cfg in classes
    }

    def slot_to_indices(slot_id: int) -> Tuple[int, int]:
        return slot_to_day_period(slot_id, slots_per_day)

    work_items: List[Tuple[str, CourseRequirement]] = []
    for class_cfg in classes:
        for requirement in class_cfg.requirements.values():
            work_items.append((class_cfg.name, requirement))

    work_items.sort(
        key=lambda item: (
            -item[1].periods,
            not item[1].heavy,
            item[0],
            item[1].course,
        )
    )

    def adjacency_conflict(class_name: str, course: str, day_idx: int, slot_idx: int, allow_double: bool) -> bool:
        if allow_double:
            return False
        current_position = class_slot_positions.get(slot_idx)
        if current_position is None:
            return False
        for offset in (-1, 1):
            neighbor_position = current_position + offset
            if neighbor_position < 0 or neighbor_position >= len(class_slot_indices):
                continue
            neighbor_slot_idx = class_slot_indices[neighbor_position]
            neighbor_slot = slot_index(day_idx, neighbor_slot_idx, slots_per_day)
            existing = class_schedule[class_name].get(neighbor_slot)
            if existing and existing[0] == course:
                return True
        return False

    for class_name, requirement in work_items:
        course = requirement.course
        teacher_candidates = [
            teacher for teacher in course_teachers.get(course, []) if class_name in teacher.grades
        ]
        if not teacher_candidates:
            raise ValueError(f"No teacher available for course '{course}' for class '{class_name}'.")

        sessions_to_place = requirement.periods
        while sessions_to_place:
            best_choice: Optional[Tuple[float, int, TeacherConfig]] = None

            for day_idx in range(num_days):
                for slot_idx in class_slot_indices:
                    slot_id = slot_index(day_idx, slot_idx, slots_per_day)
                    if slot_id in class_schedule[class_name]:
                        continue

                    if adjacency_conflict(class_name, course, day_idx, slot_idx, requirement.allow_double):
                        continue

                    course_count_today = class_day_course_count[class_name][day_idx].get(course, 0)

                    for teacher in teacher_candidates:
                        if slot_id in teacher_schedule[teacher.name]:
                            continue
                        if slot_id in teacher.forbidden_slots:
                            continue
                        # Daily limit check relaxed/removed as per user request
                        # if teacher_day_load[teacher.name][day_idx] >= teacher.daily_limit:
                        #     continue

                        # STRICT CONSTRAINT: One course per day per class
                        # Unless "allow_double" is explicitly True
                        if not requirement.allow_double:
                            if course_count_today > 0:
                                continue

                        score = 0.0

                        if slot_id in teacher.preferred_slots:
                            score += 3.0

                        if requirement.heavy:
                            if class_slot_positions[slot_idx] < morning_periods:
                                score += 2.0
                            else:
                                score -= 1.0
                            score -= 2.0 * class_day_heavy_count[class_name][day_idx]

                        score -= 0.25 * course_count_today

                        remaining_capacity = teacher.daily_limit - teacher_day_load[teacher.name][day_idx]
                        if remaining_capacity == 1:
                            score -= 0.5

                        score -= 0.01 * slot_id

                        if best_choice is None or score > best_choice[0]:
                            best_choice = (score, slot_id, teacher)

            if best_choice is None:
                raise ValueError(
                    f"Unable to place course '{course}' for class '{class_name}'. "
                    "Try relaxing preferences or daily limits."
                )

            _, slot_id, chosen_teacher = best_choice
            day_idx, slot_idx = slot_to_indices(slot_id)

            class_schedule[class_name][slot_id] = (course, chosen_teacher.name)
            teacher_schedule[chosen_teacher.name][slot_id] = class_name
            teacher_day_load[chosen_teacher.name][day_idx] += 1
            class_day_course_count[class_name][day_idx][course] = (
                class_day_course_count[class_name][day_idx].get(course, 0) + 1
            )
            if requirement.heavy:
                class_day_heavy_count[class_name][day_idx] += 1

            sessions_to_place -= 1

    class_timetables: Dict[str, List[Dict[str, List[str]]]] = {}
    for class_cfg in classes:
        entries: List[Dict[str, List[str]]] = []
        for day_idx, day_name in enumerate(days):
            row: List[str] = []
            for slot_idx, slot in enumerate(time_slots):
                slot_id = slot_index(day_idx, slot_idx, slots_per_day)
                course_teacher = class_schedule[class_cfg.name].get(slot_id)
                if course_teacher:
                    course_value, teacher_name = course_teacher
                    row.append(f"{course_value} ({teacher_name})")
                elif slot.is_break:
                    row.append(slot.label or "Break")
                else:
                    row.append("Free")
            entries.append({"day": day_name, "periods": row})
        class_timetables[class_cfg.name] = entries

    teacher_timetables: Dict[str, List[Dict[str, List[str]]]] = {}
    for teacher in teachers:
        entries: List[Dict[str, List[str]]] = []
        for day_idx, day_name in enumerate(days):
            row: List[str] = []
            for slot_idx, slot in enumerate(time_slots):
                slot_id = slot_index(day_idx, slot_idx, slots_per_day)
                class_name = teacher_schedule[teacher.name].get(slot_id)
                if slot.is_break:
                    row.append(slot.label or "Break")
                elif class_name:
                    course_value, _ = class_schedule[class_name][slot_id]
                    row.append(f"{course_value} - {class_name}")
                else:
                    row.append("Free")
            entries.append({"day": day_name, "periods": row})
        teacher_timetables[teacher.name] = entries

    return {
        "days": days,
        "period_labels": period_labels,
        "slot_types": slot_types,
        "class_timetables": class_timetables,
        "teacher_timetables": teacher_timetables,
    }


# --- Routes ---

@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        username = request.form.get("username")
        password = request.form.get("password")
        user = User.query.filter_by(username=username).first()
        if user and user.check_password(password):
            login_user(user)
            if user.role == "admin":
                return redirect(url_for("index"))
            else:
                return redirect(url_for("dashboard"))
        flash("Invalid username or password")
    return render_template("login.html")

@app.route("/logout")
@login_required
def logout():
    logout_user()
    return redirect(url_for("login"))

@app.route("/")
@login_required
def index():
    if current_user.role != "admin":
        return redirect(url_for("dashboard"))
    # New Home Page (Dashboard)
    # Check status of each grade (1-12)
    grade_status = {}
    timetables = Timetable.query.all()
    
    for i in range(1, 13):
        grade_key = str(i)
        found = False
        
        # Check if any saved timetable is for this grade
        for t in timetables:
            # Check Title
            if f"Grade {i}" in t.title:
                found = True
                break
            
            # Check content (fallback)
            try:
                if f"Grade {i}" in t.data_json:
                    found = True
                    break
            except:
                continue
        
        if found:
            grade_status[grade_key] = "Ready"
        # Else leave it None/Empty so template shows "Empty"
        
    return render_template("home.html", grade_status=grade_status)



@app.route("/api/timetables")
@login_required
def api_timetables():
    if current_user.role != "admin":
        return jsonify({"error": "Unauthorized"}), 403
        
    timetables = Timetable.query.order_by(Timetable.created_at.desc()).all()
    return jsonify([{
        "id": t.id,
        "title": t.title,
        "created_at": t.created_at.strftime('%Y-%m-%d %H:%M')
    } for t in timetables])

@app.route("/dashboard")
@login_required
def dashboard():
    if current_user.role == "admin":
        return redirect(url_for("index"))
        
    # For Teachers and Students
    my_timetables = []
    all_timetables = Timetable.query.order_by(Timetable.created_at.desc()).all()
    
    for t in all_timetables:
        try:
            data = json.loads(t.data_json)
            
            if current_user.role == "teacher":
                # Find teacher's schedule
                teacher_name = None
                
                print(f"DEBUG: Checking timetable {t.id} for user '{current_user.username}'")
                
                if "teacher_timetables" in data:
                    available_teachers = list(data["teacher_timetables"].keys())
                    print(f"DEBUG: Available teachers in timetable: {available_teachers}")
                    
                    for t_name in available_teachers:
                        # Normalize for comparison
                        norm_username = current_user.username.lower().strip()
                        norm_t_name = t_name.lower().replace(" ", "")
                        
                        # Check 1: Exact match of username to name (ignoring spaces/case)
                        if norm_username == norm_t_name:
                            teacher_name = t_name
                            break
                        
                        # Check 2: Username is contained in name (e.g. 'john' in 'john doe')
                        if norm_username in norm_t_name:
                            teacher_name = t_name
                            break
                            
                        # Check 3: Name is contained in username (e.g. 'john doe' in 'johndoe123')
                        if norm_t_name in norm_username:
                            teacher_name = t_name
                            break
                
                if teacher_name:
                    print(f"DEBUG: Found match! User '{current_user.username}' mapped to '{teacher_name}'")
                    
                    # Extract Grade for filtering
                    grade_match = re.search(r"Grade \d+", t.title)
                    grade_name = grade_match.group(0) if grade_match else t.title

                    my_timetables.append({
                        "id": t.id,
                        "title": t.title,
                        "grade": grade_name,
                        "created_at": t.created_at,
                        "schedule": data["teacher_timetables"][teacher_name],
                        "period_labels": data.get("period_labels", []),
                        "days": data.get("days", [])
                    })
                else:
                    print(f"DEBUG: No match found for '{current_user.username}' in timetable {t.id}")

            elif current_user.role == "student":
                # Show ONLY the student's assigned grade timetable
                if "class_timetables" in data:
                    student_grade = current_user.grade_level
                    
                    # If student has no grade assigned, maybe show nothing or all?
                    # User request implies strict filtering.
                    if student_grade and student_grade in data["class_timetables"]:
                        schedule = data["class_timetables"][student_grade]
                        my_timetables.append({
                            "id": t.id,
                            "title": f"{student_grade} Schedule",
                            "grade": student_grade,
                            "created_at": t.created_at,
                            "schedule": schedule,
                            "period_labels": data.get("period_labels", []),
                            "days": data.get("days", [])
                        })
                    elif not student_grade:
                         # Fallback if no grade assigned: Show all? Or show nothing?
                         # Let's show all for unassigned students to avoid empty state confusion, 
                         # or maybe just show nothing. 
                         # Given the request "grade one student should only see grade 1", 
                         # let's assume unassigned sees nothing or needs assignment.
                         # For now, I'll keep the old behavior ONLY if grade is missing, 
                         # but practically all students should have a grade.
                         pass

        except Exception as e:
            print(f"Error parsing timetable {t.id}: {e}")
            continue
            
    # --- Calendar Logic ---
    from datetime import timedelta
    
    # 1. Get Term Start
    term_start_setting = SchoolSettings.query.filter_by(key="term_start").first()
    term_start = datetime.strptime(term_start_setting.value, "%Y-%m-%d").date() if term_start_setting and term_start_setting.value else datetime.now().date()
    
    # 2. Calculate Week Offset
    # Default to current week relative to term start
    today = datetime.now().date()
    days_since_start = (today - term_start).days
    current_week_offset = days_since_start // 7
    
    # Get requested offset from URL
    try:
        week_offset = int(request.args.get("week", current_week_offset))
    except:
        week_offset = current_week_offset
        
    # 3. Calculate Dates for this Week
    # Week starts on Monday
    # term_start might not be a Monday, so we align to the Monday of that week
    term_start_monday = term_start - timedelta(days=term_start.weekday())
    view_week_monday = term_start_monday + timedelta(weeks=week_offset)
    
    week_start_str = view_week_monday.strftime("%b %d")
    week_end_str = (view_week_monday + timedelta(days=4)).strftime("%b %d") # Friday
    current_week_num = week_offset + 1
    
    # Map Day Name to Date
    # e.g. {"Monday": "2023-10-12", ...}
    day_dates = {}
    week_dates = [] # List of date objects for holiday checking
    for i, day_name in enumerate(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]):
        d = view_week_monday + timedelta(days=i)
        day_dates[day_name] = d
        week_dates.append(d)
        
    # 4. Fetch Holidays for this week
    holidays = Holiday.query.filter(Holiday.date.in_(week_dates)).all()
    holiday_map = {h.date: h.name for h in holidays}

    # --- Inject Dates into Individual Timetables ---
    for t_entry in my_timetables:
        new_schedule = []
        for row in t_entry["schedule"]:
            day_name = row["day"]
            date_obj = day_dates.get(day_name)
            
            # Create a copy or new dict to avoid mutating original if needed (though here it's fine)
            new_row = row.copy()
            new_row["date"] = date_obj.strftime("%b %d") if date_obj else ""
            new_row["is_holiday"] = date_obj in holiday_map
            new_row["holiday_name"] = holiday_map.get(date_obj, "")
            new_schedule.append(new_row)
        t_entry["schedule"] = new_schedule

    # --- Merge Logic & Filter Extraction ---
    merged_schedule = []
    all_subjects = set()
    all_grades = set()
    period_labels = []
    
    if my_timetables:
        # 1. Determine Structure (Days & Periods) from first timetable
        first_t = my_timetables[0]
        period_labels = first_t["period_labels"]
        days = first_t["days"]
        
        # Initialize Merged Grid
        merged_grid = {day: ["Free"] * len(period_labels) for day in days}
        
        for t in my_timetables:
            # Extract Grade Name for Filter
            grade_match = re.search(r"Grade \d+", t["title"])
            if grade_match:
                all_grades.add(grade_match.group(0))
            else:
                all_grades.add(t["title"]) 

            for day_row in t["schedule"]:
                day = day_row["day"]
                if day not in merged_grid: continue 
                
                for idx, cell in enumerate(day_row["periods"]):
                    if idx >= len(merged_grid[day]): continue
                    
                    if cell != "Free" and "Break" not in cell:
                        subject = cell.split(" - ")[0].strip()
                        all_subjects.add(subject)
                        
                        current_val = merged_grid[day][idx]
                        if current_val == "Free" or "Break" in current_val:
                            merged_grid[day][idx] = cell
                        else:
                            if cell not in current_val: 
                                merged_grid[day][idx] += f" / {cell}"

        # Convert Grid back to List of Dicts for Template
        # Inject Date and Holiday Info
        for day in days:
            date_obj = day_dates.get(day)
            date_str = date_obj.strftime("%b %d") if date_obj else ""
            is_holiday = date_obj in holiday_map
            holiday_name = holiday_map.get(date_obj, "")
            
            merged_schedule.append({
                "day": day,
                "date": date_str,
                "is_holiday": is_holiday,
                "holiday_name": holiday_name,
                "periods": merged_grid[day]
            })

    # Custom sort for grades
    def grade_sort_key(g):
        match = re.search(r'\d+', g)
        if match:
            return int(match.group(0))
        return g

    all_grades = sorted(list(all_grades), key=grade_sort_key)
    all_subjects = sorted(list(all_subjects))
    
    return render_template("dashboard.html", 
                           timetables=my_timetables, 
                           merged_schedule=merged_schedule,
                           period_labels=period_labels,
                           all_subjects=all_subjects,
                           all_grades=all_grades,
                           week_offset=week_offset,
                           current_week_num=current_week_num,
                           week_start=week_start_str,
                           week_end=week_end_str)

@app.route("/teachers")
@login_required
def teachers_page():
    if current_user.role != "admin":
        return redirect(url_for("index"))
    return render_template("teachers.html")

@app.route("/api/teachers", methods=["GET", "POST"])
@login_required
def api_teachers():
    if request.method == "GET":
        teachers = Teacher.query.all()
        return jsonify([{
            "id": t.id,
            "name": t.name,
            "email": t.email, # Return email
            "weekly_classes": t.weekly_classes,
            "subjects": json.loads(t.subjects_json),
            "grades": json.loads(t.grades_json),
            "constraints": json.loads(t.constraints_json)
        } for t in teachers])
    
    if request.method == "POST":
        data = request.get_json()
        new_teacher = Teacher(
            name=data.get("name"),
            email=data.get("email", ""), # Save email
            weekly_classes=data.get("weekly_classes", 5),
            subjects_json=json.dumps(data.get("subjects", [])),
            grades_json=json.dumps(data.get("grades", [])),
            constraints_json=json.dumps(data.get("constraints", {})),
        )
        db.session.add(new_teacher)

        # Auto-create User account for teacher
        teacher_name = data.get("name", "").strip()
        teacher_email = data.get("email", "").strip()

        # Determine username: use email prefix if available, else sanitized name
        username = ""
        if teacher_email:
            username = teacher_email.split("@")[0]
        else:
            username = re.sub(r"[^a-zA-Z0-9]", "", teacher_name).lower()

        if username:
            # Check if user exists
            existing_user = User.query.filter_by(username=username).first()
            if not existing_user:
                new_user = User(username=username, role="teacher")
                new_user.set_password("password123")  # Default password
                db.session.add(new_user)
                print(f"DEBUG: Auto-created user '{username}' for teacher '{teacher_name}'")

        db.session.commit()
        return jsonify({"status": "success", "message": "Teacher added successfully"})


@app.route("/api/teachers/<int:id>", methods=["PUT", "DELETE"])
@login_required
def api_teacher_detail(id):
    teacher = Teacher.query.get_or_404(id)
    
    if request.method == "DELETE":
        db.session.delete(teacher)
        db.session.commit()
        return jsonify({"status": "success"})
        
    if request.method == "PUT":
        data = request.get_json()
        teacher.name = data.get("name", teacher.name)
        teacher.email = data.get("email", teacher.email) # Update email
        teacher.weekly_classes = data.get("weekly_classes", teacher.weekly_classes)
        teacher.subjects_json = json.dumps(data.get("subjects", json.loads(teacher.subjects_json)))
        teacher.grades_json = json.dumps(data.get("grades", json.loads(teacher.grades_json)))
        teacher.constraints_json = json.dumps(data.get("constraints", json.loads(teacher.constraints_json)))
        db.session.commit()
        return jsonify({"status": "success"})

@app.route("/grade/<grade_level>")
@login_required
def grade_solver(grade_level):
    if current_user.role != "admin":
        return redirect(url_for("index"))
    return render_template("grade_solver.html", grade_level=grade_level)

@app.route("/master")
@login_required
def master_view():
    if current_user.role != "admin":
        return redirect(url_for("index"))
    timetables = Timetable.query.order_by(Timetable.created_at.desc()).all()
    return render_template("master_view.html", timetables=timetables)

# Old Index Route renamed/removed or kept as fallback?
# Let's keep the old logic accessible if needed, but the root is now home.
# @app.route("/legacy_solver") 
# ...



@app.route("/generate", methods=["POST"])
@login_required
def generate():
    if current_user.role != "admin":
        return jsonify({"status": "error", "message": "Unauthorized"}), 403
    try:
        payload = request.get_json(force=True, silent=False)
        days, time_slots, morning_periods, class_configs, teacher_configs = normalize_payload(payload)

        # --- Cross-Grade Conflict Detection ---
        # 1. Fetch all saved timetables
        existing_timetables = Timetable.query.all()
        
        # 2. Map days to indices for the current request
        day_to_index = {day: idx for idx, day in enumerate(days)}
        slots_per_day = len(time_slots)

        # 3. Check each teacher against saved timetables
        for t_config in teacher_configs:
            for saved_t in existing_timetables:
                try:
                    # Skip if this is an old version of the SAME grade (heuristic: check title)
                    # If we are generating "Grade 2", we might want to ignore "Grade 2" saved timetables
                    # to allow re-generation.
                    # For now, we'll assume the user manages deletions, OR we can be smart:
                    # if f"Grade {payload.get('grade_level')}" in saved_t.title:
                    #     continue 
                    # Let's stick to the user's request: "if he teaches first period in grade one he cant teach..."
                    
                    saved_data = json.loads(saved_t.data_json)
                    
                    # Check if teacher exists in this saved timetable
                    if "teacher_timetables" in saved_data and t_config.name in saved_data["teacher_timetables"]:
                        teacher_schedule = saved_data["teacher_timetables"][t_config.name]
                        
                        for day_entry in teacher_schedule:
                            day_name = day_entry["day"]
                            if day_name not in day_to_index:
                                continue
                            
                            day_idx = day_to_index[day_name]
                            
                            # Iterate periods
                            for p_idx, period_content in enumerate(day_entry["periods"]):
                                # If period is BUSY (not Free and not Break)
                                if period_content != "Free" and "Break" not in period_content:
                                    # Map to current slot index
                                    # Assumption: Period indices align (P1 is index 0, etc.)
                                    if p_idx < slots_per_day:
                                        # Check if the target slot is a class slot (not a break)
                                        if not time_slots[p_idx].is_break:
                                            slot_id = slot_index(day_idx, p_idx, slots_per_day)
                                            t_config.forbidden_slots.add(slot_id)
                                            # print(f"DEBUG: Conflict found for {t_config.name} on {day_name} P{p_idx+1} from '{saved_t.title}'")

                except Exception as e:
                    print(f"Error checking conflicts in timetable {saved_t.id}: {e}")
                    continue
        # --------------------------------------

        result = solve_timetable(days, time_slots, morning_periods, class_configs, teacher_configs)
        # We don't save to DB automatically, we return result to UI.
        # UI can then call /save if desired.
        # We assign a temporary ID for this session (not used for DB retrieval yet)
        result_id = "temp_" + uuid.uuid4().hex
        response_payload = {"status": "success", "result_id": result_id, **result}
        return jsonify(response_payload)
    except ValueError as exc:
        return jsonify({"status": "error", "message": str(exc)}), 400
    except Exception as exc:
        import traceback
        traceback.print_exc()
        return jsonify({"status": "error", "message": f"Unexpected server error: {str(exc)}"}), 500

@app.route("/save", methods=["POST"])
@login_required
def save_timetable():
    if current_user.role != "admin":
        return jsonify({"status": "error", "message": "Unauthorized"}), 403
    
    data = request.get_json()
    title = data.get("title") or f"Timetable {datetime.now().strftime('%Y-%m-%d %H:%M')}"
    result_data = data.get("result")
    
    if not result_data:
        return jsonify({"status": "error", "message": "No data to save"}), 400

    timetable = Timetable(title=title, data_json=json.dumps(result_data))
    db.session.add(timetable)
    db.session.commit()
    
    return jsonify({"status": "success", "id": timetable.id})

@app.route("/delete/<int:id>", methods=["POST"])
@login_required
def delete_timetable(id):
    if current_user.role != "admin":
        return jsonify({"status": "error", "message": "Unauthorized"}), 403
    
    timetable = Timetable.query.get_or_404(id)
    db.session.delete(timetable)
    db.session.commit()
    return jsonify({"status": "success"})

@app.route("/view/<int:id>")
@login_required
def view_timetable(id):
    timetable = Timetable.query.get_or_404(id)
    return jsonify(json.loads(timetable.data_json))

@app.route("/download/<int:id>/<entity_type>/<path:entity_name>")
@login_required
def download_csv(id, entity_type, entity_name):
    # Retrieve from DB instead of memory
    timetable_entry = Timetable.query.get_or_404(id)
    result = json.loads(timetable_entry.data_json)

    days = result["days"]
    period_labels = result["period_labels"]

    if entity_type == "class":
        timetable = result["class_timetables"].get(entity_name)
    elif entity_type == "teacher":
        timetable = result["teacher_timetables"].get(entity_name)
    else:
        abort(404, description="Unknown entity type.")

    if timetable is None:
        abort(404, description="Requested entity not found.")

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Day", *period_labels])
    for day_entry in timetable:
        writer.writerow([day_entry["day"], *day_entry["periods"]])

    csv_content = output.getvalue()
    filename = f"{entity_type}_{sanitize_filename(entity_name)}.csv"
    response = Response(csv_content, mimetype="text/csv")
    response.headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    return response


def render_pdf(html_content):
    pdf_file = io.BytesIO()
    pisa_status = pisa.CreatePDF(io.BytesIO(html_content.encode("utf-8")), dest=pdf_file)
    if pisa_status.err:
        return None
    return pdf_file.getvalue()


@app.route("/download/<int:id>/pdf/<entity_type>/<path:entity_name>")
@login_required
def download_pdf(id, entity_type, entity_name):
    timetable_entry = Timetable.query.get_or_404(id)
    result = json.loads(timetable_entry.data_json)

    days = result["days"]
    period_labels = result["period_labels"]

    if entity_type == "class":
        timetable = result["class_timetables"].get(entity_name)
    elif entity_type == "teacher":
        timetable = result["teacher_timetables"].get(entity_name)
    else:
        abort(404, description="Unknown entity type.")

    if timetable is None:
        abort(404, description="Requested entity not found.")

    # --- Calendar Logic for PDF ---
    download_type = request.args.get("type", "master") # 'master', 'week', or 'full_term'
    week_offset_arg = int(request.args.get("week", 0))
    
    weeks_data = []
    
    from datetime import timedelta
    
    if download_type == "master":
        weeks_data.append({
            "title": "Master Schedule",
            "subtitle": "No Dates",
            "timetable": timetable # Raw timetable without dates
        })
        
    elif download_type == "week":
        # ... (Existing single week logic, but wrapped to return one item)
        # Get Term Start
        term_start_setting = SchoolSettings.query.filter_by(key="term_start").first()
        term_start = datetime.strptime(term_start_setting.value, "%Y-%m-%d").date() if term_start_setting and term_start_setting.value else datetime.now().date()
        
        # Calculate Week Dates
        term_start_monday = term_start - timedelta(days=term_start.weekday())
        view_week_monday = term_start_monday + timedelta(weeks=week_offset_arg)
        
        week_start_str = view_week_monday.strftime("%b %d")
        week_end_str = (view_week_monday + timedelta(days=4)).strftime("%b %d")
        
        # Map Dates & Holidays
        day_dates = {}
        week_dates = []
        for i, day_name in enumerate(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]):
            d = view_week_monday + timedelta(days=i)
            day_dates[day_name] = d
            week_dates.append(d)
            
        holidays = Holiday.query.filter(Holiday.date.in_(week_dates)).all()
        holiday_map = {h.date: h.name for h in holidays}
        
        # Create a deep copy of timetable to inject dates for this week
        import copy
        week_timetable = copy.deepcopy(timetable)
        
        # Inject Date/Holiday info into the timetable structure for the template
        for row in week_timetable:
            d_obj = day_dates.get(row['day'])
            if d_obj:
                row['date_str'] = d_obj.strftime("%b %d")
                row['is_holiday'] = d_obj in holiday_map
                row['holiday_name'] = holiday_map.get(d_obj, "")
        
        weeks_data.append({
            "title": f"Week {week_offset_arg + 1}",
            "subtitle": f"{week_start_str} - {week_end_str}",
            "timetable": week_timetable
        })

    elif download_type == "full_term":
        # Get Term Start & End
        term_start_setting = SchoolSettings.query.filter_by(key="term_start").first()
        term_end_setting = SchoolSettings.query.filter_by(key="term_end").first()
        
        term_start = datetime.strptime(term_start_setting.value, "%Y-%m-%d").date() if term_start_setting and term_start_setting.value else datetime.now().date()
        term_end = datetime.strptime(term_end_setting.value, "%Y-%m-%d").date() if term_end_setting and term_end_setting.value else (term_start + timedelta(weeks=10))

        # Align to Mondays
        term_start_monday = term_start - timedelta(days=term_start.weekday())
        
        current_monday = term_start_monday
        week_count = 0
        
        import copy
        
        while current_monday <= term_end:
            week_start_str = current_monday.strftime("%b %d")
            week_end_str = (current_monday + timedelta(days=4)).strftime("%b %d")
            
            # Map Dates & Holidays
            day_dates = {}
            week_dates = []
            for i, day_name in enumerate(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]):
                d = current_monday + timedelta(days=i)
                day_dates[day_name] = d
                week_dates.append(d)
                
            holidays = Holiday.query.filter(Holiday.date.in_(week_dates)).all()
            holiday_map = {h.date: h.name for h in holidays}
            
            # Create week-specific timetable
            week_timetable = copy.deepcopy(timetable)
            for row in week_timetable:
                d_obj = day_dates.get(row['day'])
                if d_obj:
                    row['date_str'] = d_obj.strftime("%b %d")
                    row['is_holiday'] = d_obj in holiday_map
                    row['holiday_name'] = holiday_map.get(d_obj, "")
            
            weeks_data.append({
                "title": f"Week {week_count + 1}",
                "subtitle": f"{week_start_str} - {week_end_str}",
                "timetable": week_timetable
            })
            
            current_monday += timedelta(weeks=1)
            week_count += 1

    html = render_template(
        "pdf_timetable.html",
        entity_type=entity_type.capitalize(),
        entity_name=entity_name,
        days=days,
        period_labels=period_labels,
        weeks_data=weeks_data, # Pass list of weeks
        generated_at=datetime.now().strftime("%Y-%m-%d %H:%M")
    )

    pdf_content = render_pdf(html)
    if not pdf_content:
        abort(500, description="Could not generate PDF.")

    filename = f"{entity_type}_{sanitize_filename(entity_name)}"
    if download_type == "week":
        filename += f"_Week{week_offset+1}"
    filename += ".pdf"
    
    response = Response(pdf_content, mimetype="application/pdf")
    response.headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    return response


@app.route("/users", methods=["GET", "POST"])
@login_required
def manage_users():
    if current_user.role != "admin":
        return redirect(url_for("dashboard"))
    
    if request.method == "POST":
        username = request.form.get("username")
        password = request.form.get("password")
        role = request.form.get("role")
        grade_level = request.form.get("grade_level")

        if User.query.filter_by(username=username).first():
            flash("Username already exists")
        else:
            new_user = User(username=username, role=role)
            new_user.set_password(password)
            
            if role == 'student' and grade_level:
                new_user.grade_level = grade_level
                
            db.session.add(new_user)
            db.session.commit()
            flash("User created successfully")
            
    users = User.query.all()
    
    # Group users
    grouped_users = {
        'admin': [],
        'teacher': [],
        'student': {} # Key: grade_level (or 'Unassigned'), Value: list
    }
    
    for u in users:
        if u.role == 'admin':
            grouped_users['admin'].append(u)
        elif u.role == 'teacher':
            grouped_users['teacher'].append(u)
        elif u.role == 'student':
            g = u.grade_level if u.grade_level else 'Unassigned'
            if g not in grouped_users['student']:
                grouped_users['student'][g] = []
            grouped_users['student'][g].append(u)
            
    # Sort students by grade
    sorted_students = dict(sorted(grouped_users['student'].items()))
    grouped_users['student'] = sorted_students

    return render_template("users.html", grouped_users=grouped_users)

@app.route("/users/delete/<int:user_id>", methods=["POST"])
@login_required
def delete_user(user_id):
    if current_user.role != "admin":
        return jsonify({"status": "error", "message": "Unauthorized"}), 403
    
    user = User.query.get_or_404(user_id)
    if user.id == current_user.id:
        return jsonify({"status": "error", "message": "Cannot delete yourself"}), 400
        
    db.session.delete(user)
    db.session.commit()
    return jsonify({"status": "success"})


@app.route("/users/import/wizard")
@login_required
def import_students_wizard():
    if current_user.role != "admin":
        return redirect(url_for("dashboard"))
    return render_template("import_wizard.html")

@app.route("/users/import/preview", methods=["POST"])
@login_required
def import_preview():
    if current_user.role != "admin":
        return jsonify({"status": "error", "message": "Unauthorized"}), 403
    
    data = request.json
    rows = data.get("rows", [])
    mapping = data.get("mapping", {})
    
    preview_list = []
    
    # OPTIMIZATION: Fetch all existing usernames once (normalize to lower)
    existing_usernames = set(u.username.lower() for u in User.query.with_entities(User.username).all())
    allocated_usernames = set() # Track usernames used in this batch
    
    for row in rows:
        # Extract Name
        name = ""
        if mapping["nameMode"] == "single":
            idx = int(mapping["nameFull"])
            if idx < len(row): name = row[idx]
        else:
            first = row[int(mapping["nameFirst"])] if int(mapping["nameFirst"]) < len(row) else ""
            mid = row[int(mapping["nameMiddle"])] if mapping["nameMiddle"] and int(mapping["nameMiddle"]) < len(row) else ""
            last = row[int(mapping["nameLast"])] if int(mapping["nameLast"]) < len(row) else ""
            name = f"{first} {mid} {last}".replace("  ", " ").strip()
            
        # Extract Grade
        grade_raw = row[int(mapping["grade"])] if int(mapping["grade"]) < len(row) else ""
        grade = normalize_grade(grade_raw)
        
        if not name or not grade:
            continue
            
        # Generate Username
        base_username = name.lower().replace(" ", "")
        username = generate_unique_username_optimized(base_username, existing_usernames, allocated_usernames)
        allocated_usernames.add(username)
        
        status = "valid"
        # Check if it was renamed due to DB conflict or Batch conflict
        if username != base_username:
            status = "renamed"
        elif base_username in existing_usernames:
             pass
            
        preview_list.append({
            "name": name,
            "username": username,
            "grade": grade,
            "status": status
        })
        
    return jsonify({"status": "success", "data": preview_list})

@app.route("/users/import/confirm", methods=["POST"])
@login_required
def import_confirm():
    if current_user.role != "admin":
        return jsonify({"status": "error", "message": "Unauthorized"}), 403
        
    users_data = request.json.get("users", [])
    count = 0
    
    # OPTIMIZATION: Fetch all existing usernames once (normalize to lower)
    existing_usernames = set(u.username.lower() for u in User.query.with_entities(User.username).all())
    
    for u in users_data:
        # Final safety check in memory (case insensitive)
        target_username = u["username"].lower()
        if target_username in existing_usernames:
            continue 
            
        new_user = User(username=target_username, role="student", grade_level=u["grade"])
        new_user.set_password(f"{target_username}123")
        db.session.add(new_user)
        existing_usernames.add(target_username) 
        count += 1
        
    try:
        db.session.commit()
        return jsonify({"status": "success", "count": count})
    except Exception as e:
        db.session.rollback()
        return jsonify({"status": "error", "message": str(e)})

def normalize_grade(input_str):
    # Heuristic to find grade number
    match = re.search(r'\d+', str(input_str))
    if match:
        num = int(match.group())
        if 1 <= num <= 12:
            return f"Grade {num}"
    return "Grade 1" # Default fallback

def generate_unique_username_optimized(base_name, existing_set, allocated_set):
    # Check Combined Sets
    if base_name not in existing_set and base_name not in allocated_set:
        return base_name
        
    # Append numbers
    counter = 1
    while True:
        new_name = f"{base_name}{counter}"
        if new_name not in existing_set and new_name not in allocated_set:
            return new_name
        counter += 1

@app.route("/users/import", methods=["POST"])
@login_required
def import_teachers():
    # ... (Legacy function kept for reference or removal)
    if current_user.role != "admin":
        return jsonify({"status": "error", "message": "Unauthorized"}), 403
    # ... (rest of legacy code)


@app.route("/users/reset", methods=["POST"])
@login_required
def reset_system():
    if current_user.role != "admin":
        return jsonify({"status": "error", "message": "Unauthorized"}), 403
        
    password = request.json.get("password")
    if not current_user.check_password(password):
        return jsonify({"status": "error", "message": "Incorrect password"}), 401
        
    try:
        # 1. Delete all Timetables
        Timetable.query.delete()
        
        # 2. Delete all Users except Admins
        User.query.filter(User.role != 'admin').delete()
        
        db.session.commit()
        return jsonify({"status": "success"})
    except Exception as e:
        db.session.rollback()
        return jsonify({"status": "error", "message": str(e)})


@app.route("/settings", methods=["GET"])
@login_required
def settings():
    if current_user.role != "admin":
        return redirect(url_for("dashboard"))
        
    # Fetch Settings
    settings_dict = {
        "term_start": "",
        "term_end": ""
    }
    for s in SchoolSettings.query.all():
        settings_dict[s.key] = s.value
        
    # Fetch Holidays
    holidays = Holiday.query.order_by(Holiday.date).all()
    
    return render_template("settings.html", settings=settings_dict, holidays=holidays)

@app.route("/settings/update", methods=["POST"])
@login_required
def update_settings():
    if current_user.role != "admin":
        return redirect(url_for("dashboard"))
        
    term_start = request.form.get("term_start")
    term_end = request.form.get("term_end")
    
    # Helper to update or create
    def save_setting(key, value):
        setting = SchoolSettings.query.filter_by(key=key).first()
        if not setting:
            setting = SchoolSettings(key=key)
            db.session.add(setting)
        setting.value = value

    save_setting("term_start", term_start)
    save_setting("term_end", term_end)
    
    try:
        db.session.commit()
        flash("Settings updated successfully.")
    except Exception as e:
        db.session.rollback()
        flash("Error updating settings.")
        
    return redirect(url_for("settings"))

@app.route("/settings/holiday/add", methods=["POST"])
@login_required
def add_holiday():
    if current_user.role != "admin":
        return redirect(url_for("dashboard"))
        
    date_str = request.form.get("date")
    name = request.form.get("name")
    
    try:
        date_obj = datetime.strptime(date_str, "%Y-%m-%d").date()
        holiday = Holiday(date=date_obj, name=name)
        db.session.add(holiday)
        db.session.commit()
        flash("Holiday added.")
    except Exception as e:
        db.session.rollback()
        flash(f"Error adding holiday: {str(e)}")
        
    return redirect(url_for("settings"))

@app.route("/settings/holiday/delete/<int:id>", methods=["POST"])
@login_required
def delete_holiday(id):
    if current_user.role != "admin":
        return redirect(url_for("dashboard"))
        
    holiday = Holiday.query.get_or_404(id)
    db.session.delete(holiday)
    db.session.commit()
    flash("Holiday removed.")
    return redirect(url_for("settings"))


if __name__ == "__main__":
    with app.app_context():
        db.create_all()
        create_default_users()
    app.run(debug=True)
