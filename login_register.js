var login_button = document.getElementById('login_register_buttons').children[0];
var register_button = document.getElementById('login_register_buttons').children[1];

var register_form = document.getElementById('register_form');
var login_form = document.getElementById('login_form');

var enter_button_login = document.getElementById('login_button');
var enter_button_register = document.getElementById('register_button');

var registrationRegex = {
    username: /^(?=[a-zA-Z0-9._-]{3,20}$)(?!.*[._-]{2})[a-zA-Z0-9][a-zA-Z0-9._-]*[a-zA-Z0-9]$/,
    password: /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9\s])\S{8,26}$/
};

function getRegistrationFormatError(username, password) {
    if (!registrationRegex.username.test(username)) {
        return 'Username must be 3-20 characters and use only letters, numbers, dots, underscores, or hyphens.';
    }
    if (!registrationRegex.password.test(password)) {
        return 'Password must be 8-26 characters with an uppercase letter, lowercase letter, number, and special character.';
    }
    return '';
}

function activateLogin(){
    login_form.style.display = 'flex';
    register_form.style.display = 'none';
    login_button.classList.add('active');
    register_button.classList.remove('active');
}

function activateRegister(){
    login_form.style.display = 'none';
    register_form.style.display = 'flex';
    register_button.classList.add('active');
    login_button.classList.remove('active');
}

activateLogin();
login_button.addEventListener('click', activateLogin);
register_button.addEventListener('click', activateRegister);

document.querySelectorAll('.password_toggle').forEach(function(toggleButton) {
    toggleButton.addEventListener('click', function() {
        var passwordInput = document.getElementById(toggleButton.dataset.target);
        var isVisible = passwordInput.type === 'text';

        passwordInput.type = isVisible ? 'password' : 'text';
        toggleButton.textContent = isVisible ? 'Show' : 'Hide';
        toggleButton.setAttribute('aria-label', isVisible ? 'Show password' : 'Hide password');
        toggleButton.setAttribute('aria-pressed', String(!isVisible));
    });
});

// Loading state on the Login / Register button: spinner + text, no second click while the request runs.
function setBusy(button, busyText) {
    if (busyText) {
        button.dataset.label = button.textContent;
        button.classList.add('is_loading');
        button.setAttribute('aria-busy', 'true');
        button.replaceChildren();
        var spinner = document.createElement('span');
        spinner.className = 'btn_spinner';
        button.append(spinner, document.createTextNode(busyText));
    } else {
        button.classList.remove('is_loading');
        button.removeAttribute('aria-busy');
        button.textContent = button.dataset.label || button.textContent;
    }
}

var STAFF_EMAIL_DOMAIN = '@quiz-community.test';

enter_button_login.addEventListener('click', async function() {
    if (enter_button_login.classList.contains('is_loading')) return;
    var email = document.getElementById('login_email').value.trim();
    var password = document.getElementById('login_password').value;
    // Staff accounts sign in with a short name (e.g. "admin") instead of an email.
    if (email && email.indexOf('@') < 0) email = email.toLowerCase() + STAFF_EMAIL_DOMAIN;

    if (!email || !password) {
        document.getElementById('login_error_alert').textContent = 'Please fill in all fields.';
    } else {
        var errorAlert = document.getElementById('login_error_alert');
        errorAlert.textContent = '';
        setBusy(enter_button_login, 'Logging in...');
        try {
            var auth = await firebasePasswordRequest('accounts:signInWithPassword', email, password);
            var session = await postSession('/api/login', { idToken: auth.idToken });
            window.location.href = session.admin ? 'admin.html' : 'home.html'; // the spinner stays until the page opens
        } catch (error) {
            setBusy(enter_button_login, null);
            errorAlert.textContent = error.message || 'Unable to sign in.';
        }
    }
});

enter_button_register.addEventListener('click', async function() {
    if (enter_button_register.classList.contains('is_loading')) return;
    var firstName = document.getElementById('register_firstName').value.trim();
    var lastName = document.getElementById('register_lastName').value.trim();
    var username = document.getElementById('register_username').value;
    var email = document.getElementById('register_email').value.trim();
    var password = document.getElementById('register_password').value;
    var password_confirm = document.getElementById('register_password_confirm').value;

    if (!firstName || !lastName || !username || !email || !password || !password_confirm) {
        document.getElementById('register_error_alert').textContent = 'Please fill in all fields.';
    } else if (password !== password_confirm) {
        document.getElementById('register_error_alert').textContent = 'Passwords do not match.';
    } else {
        var errorAlert = document.getElementById('register_error_alert');
        var formatError = getRegistrationFormatError(username, password);
        if (formatError) {
            errorAlert.textContent = formatError;
            return;
        }
        errorAlert.textContent = '';
        setBusy(enter_button_register, 'Creating your account...');
        try {
            var auth = await firebasePasswordRequest('accounts:signUp', email, password);
            await postSession('/api/register', {
                idToken: auth.idToken,
                firstName: firstName,
                lastName: lastName,
                username: username
            });
            window.location.href = 'home.html';
        } catch (error) {
            setBusy(enter_button_register, null);
            errorAlert.textContent = error.message || 'Unable to register.';
        }
    }
});

async function firebasePasswordRequest(method, email, password) {
    var config = await readApiResponse(await fetch('/api/firebase-config'));
    if (!config.apiKey) throw new Error('Firebase Authentication is not configured on the server.');
    var response = await fetch('https://identitytoolkit.googleapis.com/v1/' + method + '?key=' + encodeURIComponent(config.apiKey), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email, password: password, returnSecureToken: true })
    });
    var result = await response.json();
    if (!response.ok) throw new Error(firebaseAuthError(result.error && result.error.message));
    return result;
}

function firebaseAuthError(code) {
    var messages = {
        'EMAIL_EXISTS': 'An account already exists with this email.',
        'INVALID_EMAIL': 'Enter a valid email address.',
        'INVALID_LOGIN_CREDENTIALS': 'Incorrect email or password.',
        'EMAIL_NOT_FOUND': 'Incorrect email or password.',
        'INVALID_PASSWORD': 'Incorrect email or password.',
        'WEAK_PASSWORD': 'Choose a stronger password.',
        'CONFIGURATION_NOT_FOUND': 'Firebase Authentication is not set up for this project yet. In Firebase Console, open Authentication, click Get started, and enable Email/Password sign-in. Then confirm FIREBASE_API_KEY belongs to this same Firebase project.',
        'OPERATION_NOT_ALLOWED': 'Email and password sign-in is not enabled in Firebase Authentication.'
    };
    return messages[code] || 'Firebase Authentication request failed: ' + (code || 'unknown error');
}

async function postSession(url, payload) {
    var response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });
    return readApiResponse(response);
}

async function readApiResponse(response) {
    var responseText = await response.text();
    var result;

    try {
        result = responseText ? JSON.parse(responseText) : null;
    } catch (_error) {
        result = null;
    }

    if (!result) {
        if (response.status === 404 || response.status === 405) {
            throw new Error('The API server was not found. Start the app with "npm start" and open http://localhost:3000.');
        }
        throw new Error('The server returned an empty or invalid response (HTTP ' + response.status + '). Check that the app is running with "npm start".');
    }
    if (!response.ok) throw new Error(result.error || 'Request failed (HTTP ' + response.status + ').');
    return result;
}
