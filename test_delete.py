import requests
import json

BASE_URL = "http://127.0.0.1:5000"
SESSION = requests.Session()

def login(username, password):
    print(f"Logging in as {username}...")
    res = SESSION.post(f"{BASE_URL}/login", data={"username": username, "password": password})
    if res.url.endswith("/dashboard") or res.url.endswith("/"):
        print("Login successful.")
        return True
    print(f"Login failed. URL: {res.url}")
    return False

def create_dummy_timetable():
    print("Creating dummy timetable...")
    payload = {
        "title": "Test Timetable",
        "result": {
            "days": ["Mon"],
            "period_labels": ["P1"],
            "class_timetables": {},
            "teacher_timetables": {}
        }
    }
    res = SESSION.post(f"{BASE_URL}/save", json=payload)
    if res.status_code == 200:
        data = res.json()
        print(f"Created timetable ID: {data['id']}")
        return data['id']
    print(f"Creation failed: {res.text}")
    return None

def delete_timetable(id):
    print(f"Deleting timetable {id}...")
    res = SESSION.post(f"{BASE_URL}/delete/{id}")
    print(f"Delete status: {res.status_code}")
    print(f"Delete response: {res.text}")
    return res.status_code == 200

def check_timetable(id):
    print(f"Checking if timetable {id} exists...")
    res = SESSION.get(f"{BASE_URL}/view/{id}")
    if res.status_code == 404:
        print("Timetable not found (Success).")
        return False
    print("Timetable still exists (Failure).")
    return True

if __name__ == "__main__":
    # Assuming admin/admin123 exists from default users
    if login("admin", "admin123"):
        tid = create_dummy_timetable()
        if tid:
            if delete_timetable(tid):
                check_timetable(tid)
