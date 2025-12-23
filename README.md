# AI Timetable Builder

Generate conflict-free elementary school timetables from a friendly web dashboard. The app runs on Flask with a greedy scheduling engine that respects teacher preferences, grade requirements, and daily limits.

## Features

- Calendar configuration (working days, periods per day)
- Teacher builder with courses, grades, preferred/forbidden slots, daily caps
- Auto-synced course requirements per class with heavy/double toggles and weekly load editing
- Customisable time slots (breaks + variable durations) and a greedy solver that spreads heavy courses, honours preferences, and avoids clashes
- Class and teacher timetable views plus per-entity CSV export

## Project Structure

```
.
├── app.py                # Flask application and greedy scheduling logic
├── requirements.txt      # Python dependencies
├── templates/            # Jinja2 templates (index.html landing page)
└── static/
    ├── css/              # Styling (styles.css)
    └── js/               # Front-end behaviour (main.js)
```

## Getting Started

### 1. Create a virtual environment

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```

### 2. Install dependencies

```powershell
pip install -r requirements.txt
```

### 3. Run the development server

```powershell
set FLASK_APP=app.py
flask run
```

Open the URL printed in the console (default: http://127.0.0.1:5000) and start configuring teachers, grades, and requirements. Saved teachers appear beneath the form; generate a timetable once all requirements look good and download CSVs class-by-class or teacher-by-teacher.

## Contributing

1. Fork the repository and clone your fork.
2. Create a topic branch off `main`.
3. Make your changes, add or update tests, and ensure `flask run` still boots cleanly.
4. Submit a pull request describing the changes.

## License

This project is distributed under the terms of the [MIT License](LICENSE).
