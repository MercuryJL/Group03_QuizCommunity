// Sample questions (Software Engineering basics), used until the AI question writer is connected.
const crypto = require('node:crypto');

const MULTIPLE_CHOICE = [
    ['Which SDLC model delivers working software in short repeated cycles?', 'Agile', ['Waterfall', 'Big Bang', 'V-Model']],
    ['In Scrum, who decides what goes into the product backlog first?', 'Product Owner', ['Scrum Master', 'Tester', 'Client\'s lawyer']],
    ['What is a short, fixed time box in Scrum called?', 'Sprint', ['Epic', 'Milestone', 'Release']],
    ['Which model finishes each phase fully before the next one starts?', 'Waterfall', ['Agile', 'Spiral', 'Prototyping']],
    ['Which model focuses most on risk analysis in every loop?', 'Spiral', ['Waterfall', 'Big Bang', 'RAD']],
    ['A requirement that says how fast a page must load is a...', 'Non-functional requirement', ['Functional requirement', 'Use case', 'Test case']],
    ['"The user can reset a password" is a...', 'Functional requirement', ['Non-functional requirement', 'Constraint', 'Risk']],
    ['Which chart shows tasks as bars along a timeline?', 'Gantt chart', ['Pie chart', 'ER diagram', 'Use case diagram']],
    ['What breaks a project into smaller work packages?', 'Work Breakdown Structure', ['Gantt chart', 'Data dictionary', 'Sequence diagram']],
    ['Which diagram shows the tables of a database and how they relate?', 'Entity Relationship Diagram', ['Activity diagram', 'Gantt chart', 'Flowchart']],
    ['Which diagram shows the steps and decisions of a process?', 'Activity diagram', ['Class diagram', 'ER diagram', 'Deployment diagram']],
    ['Which study checks if a project is worth its cost?', 'Economic feasibility', ['Technical feasibility', 'Usability test', 'Code review']],
    ['Which study checks if the team has the tools and skills?', 'Technical feasibility', ['Economic feasibility', 'Legal review', 'Market study']],
    ['Testing single functions or modules alone is called...', 'Unit testing', ['System testing', 'Acceptance testing', 'Load testing']],
    ['Testing done by the client to accept the system is called...', 'Acceptance testing', ['Unit testing', 'Integration testing', 'Smoke testing']],
    ['Testing how modules work together is called...', 'Integration testing', ['Unit testing', 'Beta testing', 'Regression testing']],
    ['Re-running old tests after a change is called...', 'Regression testing', ['Smoke testing', 'Alpha testing', 'Unit testing']],
    ['Fixing bugs after the system is released is which kind of maintenance?', 'Corrective', ['Adaptive', 'Perfective', 'Preventive']],
    ['Changing software to run on a new operating system is which maintenance?', 'Adaptive', ['Corrective', 'Perfective', 'Preventive']],
    ['What does UML stand for?', 'Unified Modeling Language', ['Universal Machine Language', 'User Model Logic', 'Unified Markup Layer']],
    ['Which UML diagram shows actors and what they can do?', 'Use case diagram', ['Class diagram', 'State diagram', 'Gantt chart']],
    ['A quick early version of a system used to get feedback is a...', 'Prototype', ['Release', 'Patch', 'Backlog']],
    ['Which Scrum meeting happens every day for about 15 minutes?', 'Daily stand-up', ['Sprint review', 'Retrospective', 'Sprint planning']],
    ['Which Scrum meeting looks back at how the team worked?', 'Sprint retrospective', ['Sprint planning', 'Daily stand-up', 'Backlog grooming']],
    ['A short user-focused description of a feature in Agile is a...', 'User story', ['Use case diagram', 'Test plan', 'Data flow']],
    ['Which phase collects what the users need?', 'Requirements gathering', ['Deployment', 'Maintenance', 'Testing']],
    ['Which tool tracks changes to code over time?', 'Version control', ['Compiler', 'Debugger', 'Spreadsheet']],
    ['What is Git?', 'A version control system', ['A programming language', 'A database', 'A web browser']],
    ['Measuring how much of the code the tests run is called...', 'Code coverage', ['Code review', 'Refactoring', 'Profiling']],
    ['Improving code structure without changing what it does is...', 'Refactoring', ['Debugging', 'Deploying', 'Testing']],
];

const TRUE_FALSE = [
    ['Agile delivers software in small, repeated iterations.', 'True'],
    ['In Waterfall, the team can easily go back to an earlier phase.', 'False'],
    ['A Gantt chart shows tasks along a timeline.', 'True'],
    ['A functional requirement describes how fast the system must be.', 'False'],
    ['The Product Owner manages the product backlog in Scrum.', 'True'],
    ['A sprint in Scrum has no fixed length.', 'False'],
    ['Unit testing checks single modules on their own.', 'True'],
    ['Acceptance testing is done before any code is written.', 'False'],
    ['An ER diagram shows database tables and their relationships.', 'True'],
    ['A use case diagram shows actors and their goals.', 'True'],
    ['Refactoring changes what the program does.', 'False'],
    ['Regression testing re-runs old tests after a change.', 'True'],
    ['The Spiral model focuses on risk in every loop.', 'True'],
    ['A prototype is the final released product.', 'False'],
    ['Git is a version control system.', 'True'],
    ['Economic feasibility checks if the project is worth its cost.', 'True'],
    ['Corrective maintenance adds brand-new features.', 'False'],
    ['A Work Breakdown Structure splits a project into smaller tasks.', 'True'],
    ['UML stands for Universal Machine Language.', 'False'],
    ['The daily stand-up is a long weekly meeting.', 'False'],
    ['A user story describes a feature from the user\'s point of view.', 'True'],
    ['Non-functional requirements include security and speed.', 'True'],
    ['Integration testing checks how modules work together.', 'True'],
    ['The Waterfall model is the same as Agile.', 'False'],
    ['An activity diagram shows the steps of a process.', 'True'],
    ['Adaptive maintenance fixes typing mistakes in the code.', 'False'],
    ['A sprint retrospective looks back at how the team worked.', 'True'],
    ['Technical feasibility checks the team\'s tools and skills.', 'True'],
    ['Code coverage measures how fast the code runs.', 'False'],
    ['Requirements gathering comes before design.', 'True'],
];

const FILL_BLANK = [
    ['In Scrum, a fixed time box of work is called a ____.', 'sprint'],
    ['The SDLC model with short repeated cycles is called ____.', 'Agile'],
    ['The model where each phase finishes before the next is ____.', 'Waterfall'],
    ['A chart that shows tasks as bars on a timeline is a ____ chart.', 'Gantt'],
    ['The person who manages the product backlog is the Product ____.', 'Owner'],
    ['An early working model used for feedback is a ____.', 'prototype'],
    ['Testing one module on its own is ____ testing.', 'unit'],
    ['Re-running old tests after a change is ____ testing.', 'regression'],
    ['Improving code without changing what it does is ____.', 'refactoring'],
    ['Git is a version ____ system.', 'control'],
    ['The S in SDLC stands for ____.', 'Software'],
    ['A diagram of tables and relationships is an ____ diagram.', 'ER'],
    ['The model that focuses on risk in each loop is the ____ model.', 'Spiral'],
    ['A feature told from the user\'s view is a user ____.', 'story'],
    ['Fixing bugs after release is ____ maintenance.', 'corrective'],
    ['The study of whether a project is worth its cost is ____ feasibility.', 'economic'],
    ['The daily Scrum meeting is called the daily ____.', 'stand-up'],
    ['The L in UML stands for ____.', 'Language'],
    ['A diagram of actors and goals is a use ____ diagram.', 'case'],
    ['Splitting a project into work packages makes a Work ____ Structure.', 'Breakdown'],
    ['Testing how modules work together is ____ testing.', 'integration'],
    ['The client\'s final test before accepting the system is ____ testing.', 'acceptance'],
    ['A requirement about speed or security is a non-____ requirement.', 'functional'],
    ['The meeting that looks back at a sprint is the sprint ____.', 'retrospective'],
    ['A list of all features still to build is the product ____.', 'backlog'],
    ['Changing software for a new platform is ____ maintenance.', 'adaptive'],
    ['The percentage of code run by tests is code ____.', 'coverage'],
    ['A step-by-step process diagram in UML is an ____ diagram.', 'activity'],
    ['Finding and removing errors in code is called ____.', 'debugging'],
    ['Putting the finished system on the real server is called ____.', 'deployment'],
];

function shuffle(list) {
    const copy = list.slice();
    for (let i = copy.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}
const id = () => crypto.randomBytes(6).toString('hex');

function sampleQuestions(type, count) {
    if (type === 'True or False') {
        return shuffle(TRUE_FALSE).slice(0, count).map(([text, answer]) => ({ id: id(), text, choices: ['True', 'False'], answer }));
    }
    if (type === 'Fill in the blank') {
        return shuffle(FILL_BLANK).slice(0, count).map(([text, answer]) => ({ id: id(), text, choices: [], answer }));
    }
    return shuffle(MULTIPLE_CHOICE).slice(0, count).map(([text, answer, wrong]) => ({ id: id(), text, choices: shuffle([answer, ...wrong]), answer }));
}

module.exports = { sampleQuestions };
