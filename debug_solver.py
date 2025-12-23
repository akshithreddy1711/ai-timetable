
import json
from app import app, db, User

def test_generation():
    client = app.test_client()
    
    # Login
    with app.app_context():
        # Ensure admin exists
        if not User.query.filter_by(username="admin").first():
            print("Creating admin user...")
            admin = User(username="admin", role="admin")
            admin.set_password("admin123")
            db.session.add(admin)
            db.session.commit()

    login_res = client.post("/login", data={"username": "admin", "password": "admin123"}, follow_redirects=True)
    if b"Dashboard" not in login_res.data and b"AI Timetable" not in login_res.data:
        print("Login failed!")
        print(login_res.data)
        return

    print("Login successful.")

    # Construct Payload matching user screenshot
    payload = {
        "days": ["Mon", "Tue", "Wed", "Thu", "Fri"],
        "time_slots": [
            {"id": "s1", "label": "Period 1", "start_time": "09:00", "end_time": "10:00", "type": "class", "duration_minutes": 60},
            {"id": "s2", "label": "Period 2", "start_time": "10:00", "end_time": "11:00", "type": "class", "duration_minutes": 60},
            {"id": "s3", "label": "Period 3", "start_time": "11:00", "end_time": "12:00", "type": "class", "duration_minutes": 60}
        ],
        "classes": [
            {
                "name": "Grade 1",
                "requirements": [
                    {"course": "Math", "periods": 5, "heavy": False, "allow_double": False},
                    {"course": "bio", "periods": 5, "heavy": False, "allow_double": False},
                    {"course": "phy", "periods": 5, "heavy": False, "allow_double": False}
                ]
            }
        ],
        "teachers": [
            {
                "name": "jim corbet",
                "courses": ["Math"],
                "grades": ["Grade 1"],
                "daily_limit": 3,
                "preferred_slots": [],
                "forbidden_slots": []
            },
            {
                "name": "asjfh",
                "courses": ["bio"],
                "grades": ["Grade 1"],
                "daily_limit": 3,
                "preferred_slots": [],
                "forbidden_slots": []
            },
            {
                "name": "qwiej",
                "courses": ["phy"],
                "grades": ["Grade 1"],
                "daily_limit": 3,
                "preferred_slots": [],
                "forbidden_slots": []
            }
        ],
        "grade_level": "1"
    }

    print("Sending payload...")
    res = client.post("/generate", json=payload)
    
    print(f"Status Code: {res.status_code}")
    print("Response Data:")
    print(res.data.decode('utf-8'))

if __name__ == "__main__":
    test_generation()
