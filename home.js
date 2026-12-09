var home_button = document.getElementById("bottom_bar").children[0];
var profile_button = document.getElementById("bottom_bar").children[1];
var addFile_button = document.getElementById("bottom_bar").children[2];
var settings_button = document.getElementById("bottom_bar").children[3];
var logout_button = document.getElementById("bottom_bar").children[4];

var home_section = document.getElementById("home_container");
var profile_section = document.getElementById("profile_container");
var addFile_section = document.getElementById("addFile_container");
var settings_section = document.getElementById("settings_container");

home_section.style.display = "block";
profile_section.style.display = "none";
addFile_section.style.display = "none";
settings_section.style.display = "none";

var themeInputs = document.querySelectorAll('input[name="theme_choice"]');
var settingsStatus = document.getElementById("settings_status");
var visibilityPreference = document.getElementById("default_folder_visibility");
var reduceMotionPreference = document.getElementById("reduce_motion");

function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("study_space_theme", theme);
}

var savedTheme = localStorage.getItem("study_space_theme") || "dark";
setTheme(savedTheme);
themeInputs.forEach(function(input) {
    input.checked = input.value === savedTheme;
    input.addEventListener("change", function() {
        if (!input.checked) return;
        setTheme(input.value);
        settingsStatus.textContent = "" + input.value.charAt(0).toUpperCase() + input.value.slice(1) + " theme applied.";
    });
});

visibilityPreference.value = localStorage.getItem("study_space_folder_visibility") || "private";
document.getElementById("new_quiz_folder_visibility").value = visibilityPreference.value;
visibilityPreference.addEventListener("change", function() {
    localStorage.setItem("study_space_folder_visibility", visibilityPreference.value);
    document.getElementById("new_quiz_folder_visibility").value = visibilityPreference.value;
    settingsStatus.textContent = "New folder default saved.";
});

reduceMotionPreference.checked = localStorage.getItem("study_space_reduce_motion") === "true";
document.documentElement.classList.toggle("reduce_motion", reduceMotionPreference.checked);
reduceMotionPreference.addEventListener("change", function() {
    localStorage.setItem("study_space_reduce_motion", reduceMotionPreference.checked);
    document.documentElement.classList.toggle("reduce_motion", reduceMotionPreference.checked);
    settingsStatus.textContent = reduceMotionPreference.checked ? "Reduced motion enabled." : "Animations enabled.";
});


home_button.addEventListener("click", function() {
    home_section.style.display = "block";
    profile_section.style.display = "none";
    addFile_section.style.display = "none";
    settings_section.style.display = "none";
});

profile_button.addEventListener("click", function() {
    profile_section.style.display = "block";
    home_section.style.display = "none";
    addFile_section.style.display = "none";
    settings_section.style.display = "none";
});

addFile_button.addEventListener("click", function() {
    addFile_section.style.display = "block";
    home_section.style.display = "none";
    profile_section.style.display = "none";
    settings_section.style.display = "none";
});

settings_button.addEventListener("click", function() {
    settings_section.style.display = "block";
    home_section.style.display = "none";
    profile_section.style.display = "none";
    addFile_section.style.display = "none";
});

logout_button.addEventListener("click", function() {
    document.getElementById("logout_confirmation").showModal();
});

document.getElementById("logout_confirmation").addEventListener("close", function(event) {
    if (event.target.returnValue !== "confirm") return;
    fetch("/api/logout", { method: "POST" }).finally(function() {
        window.location.href = "login_register.html";
    });
});

async function apiRequest(url, options) {
    var response = await fetch(url, options || {});
    var body = await response.json().catch(function() { return {}; });
    if (!response.ok) {
        if (response.status === 401) window.location.href = "login_register.html";
        throw new Error(body.error || "Request failed (HTTP " + response.status + ").");
    }
    return body;
}

function fullName(user) {
    return [user.first_name, user.last_name].filter(Boolean).join(" ") || user.username;
}

window.loadPublicFolders = async function() {
    var container = document.getElementById("friend_public_folders");
    if (!container) return;
    try {
        var result = await apiRequest("/api/public-folders");
        container.replaceChildren();
        if (!result.folders.length) {
            var empty = document.createElement("p");
            empty.className = "public_folder_empty";
            empty.textContent = "No public folders yet. Make one public from your Quiz Folders section.";
            container.appendChild(empty);
            return;
        }
        result.folders.forEach(function(folder) {
            var card = document.createElement("article");
            card.className = "friend_folder_card";
            card.dataset.folderId = folder.id;
            var author = document.createElement("div");
            author.className = "friend_folder_author";
            var avatar = document.createElement("div");
            avatar.className = "feed_avatar avatar_purple";
            avatar.setAttribute("aria-hidden", "true");
            avatar.textContent = [folder.first_name, folder.last_name].filter(Boolean).map(function(part) { return part[0]; }).join("").toUpperCase() || folder.username.slice(0, 2).toUpperCase();
            var identity = document.createElement("div");
            var name = document.createElement("h3");
            name.textContent = fullName(folder);
            var username = document.createElement("p");
            username.textContent = "@" + folder.username;
            identity.append(name, username);
            var badge = document.createElement("span");
            badge.className = "visibility_badge";
            badge.textContent = "Public";
            author.append(avatar, identity);
            if (!folder.mine && window.QuizReport) author.append(window.QuizReport.folderButton(folder));
            author.append(badge);

            var content = document.createElement("div");
            content.className = "friend_folder_content";
            var icon = document.createElement("span");
            icon.className = "large_folder_icon";
            icon.setAttribute("aria-hidden", "true");
            icon.textContent = "📁";
            var details = document.createElement("div");
            var title = document.createElement("h2");
            title.textContent = folder.name;
            details.appendChild(title);
            content.append(icon, details);

            var footer = document.createElement("div");
            footer.className = "friend_folder_footer";
            var count = document.createElement("span");
            count.textContent = folder.file_count + (folder.file_count === 1 ? " quiz" : " quizzes");
            footer.appendChild(count);
            card.append(author, content, footer);
            container.appendChild(card);
        });
    } catch (error) {
        container.replaceChildren();
        var failed = document.createElement("p");
        failed.className = "public_folder_empty";
        failed.textContent = error.message;
        container.appendChild(failed);
    }
};
window.loadPublicFolders();

async function loadProfile() {
    try {
        var profile = await apiRequest("/api/me");
        document.getElementById("profile_name").textContent = fullName(profile.user);
        document.getElementById("profile_bio").textContent = "@" + profile.user.username;
        if (profile.user.profile_photo) document.getElementById("profile_image").src = profile.user.profile_photo;
        if (profile.user.cover_photo) document.getElementById("cover_image").src = profile.user.cover_photo;
        await loadFriends();
    } catch (error) {
        document.getElementById("friend_status").textContent = error.message;
    }
}

async function loadFriends() {
    var result = await apiRequest("/api/friends");
    var list = document.getElementById("friends_ulists");
    list.replaceChildren();
    document.getElementById("friends_count").textContent = result.friends.length + (result.friends.length === 1 ? " friend" : " friends");

    var pendingList = document.getElementById("friend_pending_ulists");
    pendingList.replaceChildren();
    var pendingCount = result.incoming.length + result.outgoing.length;
    document.getElementById("pending_count").textContent = pendingCount + (pendingCount === 1 ? " request" : " requests");

    result.incoming.forEach(function(user) {
        pendingList.appendChild(createPendingFriendItem(user, "incoming"));
    });
    result.outgoing.forEach(function(user) {
        pendingList.appendChild(createPendingFriendItem(user, "outgoing"));
    });

    if (!pendingCount) {
        var emptyPending = document.createElement("li");
        emptyPending.textContent = "No pending friend requests.";
        pendingList.appendChild(emptyPending);
    }

    if (!result.friends.length) {
        var empty = document.createElement("li");
        empty.textContent = "No friends yet. Search by username to add someone.";
        list.appendChild(empty);
        return;
    }

    result.friends.forEach(function(friend) {
        var item = document.createElement("li");
        var identity = document.createElement("div");
        identity.className = "friend_user_identity";
        var name = document.createElement("strong");
        name.textContent = fullName(friend);
        var username = document.createElement("small");
        username.textContent = "@" + friend.username;
        identity.append(name, username);

        var remove = document.createElement("button");
        remove.type = "button";
        remove.className = "remove_friend_button";
        remove.textContent = "Remove";
        remove.setAttribute("aria-label", "Remove " + friend.username + " from friends");
        remove.addEventListener("click", async function() {
            remove.disabled = true;
            try {
                await apiRequest("/api/friends/" + encodeURIComponent(friend.id), { method: "DELETE" });
                await loadFriends();
            } catch (error) {
                document.getElementById("friend_status").textContent = error.message;
                remove.disabled = false;
            }
        });
        item.append(identity, remove);
        list.appendChild(item);
    });
}

function createPendingFriendItem(user, type) {
    var item = document.createElement("li");
    var identity = document.createElement("div");
    identity.className = "friend_user_identity";
    var name = document.createElement("strong");
    name.textContent = fullName(user);
    var username = document.createElement("small");
    username.textContent = "@" + user.username;
    identity.append(name, username);

    var actions = document.createElement("div");
    actions.className = "pending_friend_actions";

    if (type === "incoming") {
        var accept = document.createElement("button");
        accept.type = "button";
        accept.textContent = "Accept";
        accept.addEventListener("click", async function() {
            accept.disabled = true;
            try {
                await apiRequest("/api/friends/" + encodeURIComponent(user.id) + "/accept", { method: "PATCH" });
                document.getElementById("friend_status").textContent = "Accepted @" + user.username + " as a friend.";
                await loadFriends();
            } catch (error) {
                document.getElementById("friend_status").textContent = error.message;
                accept.disabled = false;
            }
        });
        actions.appendChild(accept);
    }

    var cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "remove_friend_button";
    cancel.textContent = type === "incoming" ? "Decline" : "Cancel";
    cancel.addEventListener("click", async function() {
        cancel.disabled = true;
        try {
            await apiRequest("/api/friends/" + encodeURIComponent(user.id), { method: "DELETE" });
            await loadFriends();
        } catch (error) {
            document.getElementById("friend_status").textContent = error.message;
            cancel.disabled = false;
        }
    });
    actions.appendChild(cancel);

    item.append(identity, actions);
    return item;
}

var addFriendForm = document.getElementById("add_friend_form");
addFriendForm.addEventListener("submit", async function(event) {
    event.preventDefault();
    var username = document.getElementById("friend_username").value.trim();
    var status = document.getElementById("friend_status");
    var resultsList = document.getElementById("friend_search_results");
    status.textContent = "Searching…";
    resultsList.replaceChildren();

    try {
        var search = await apiRequest("/api/users?query=" + encodeURIComponent(username));
        if (!search.users.length) {
            status.textContent = "No matching users found.";
            return;
        }
        status.textContent = "Select a user to add:";
        search.users.forEach(function(user) {
            var item = document.createElement("li");
            var identity = document.createElement("div");
            identity.className = "friend_user_identity";
            var name = document.createElement("strong");
            name.textContent = fullName(user);
            var handle = document.createElement("small");
            handle.textContent = "@" + user.username;
            identity.append(name, handle);
            var add = document.createElement("button");
            add.type = "button";
            add.textContent = "Add friend";
            add.addEventListener("click", async function() {
                add.disabled = true;
                try {
                    await apiRequest("/api/friends", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ username: user.username })
                    });
                        status.textContent = "Friend request sent to @" + user.username + ".";
                    resultsList.replaceChildren();
                    await loadFriends();
                } catch (error) {
                    status.textContent = error.message;
                    add.disabled = false;
                }
            });
            item.append(identity, add);
            resultsList.appendChild(item);
        });
    } catch (error) {
        status.textContent = error.message;
    }
});

loadProfile();

function saveSelectedImage(inputId, imageId, fieldName, maxDimension) {
    var input = document.getElementById(inputId);
    var image = document.getElementById(imageId);
    var status = document.getElementById("profile_photo_status");

    input.addEventListener("change", async function() {
        var file = input.files && input.files[0];
        if (!file) return;
        if (!file.type.startsWith("image/")) {
            status.textContent = "Please choose an image file.";
            input.value = "";
            return;
        }
        if (file.size > 12 * 1024 * 1024) {
            status.textContent = "Choose an image smaller than 12 MB.";
            input.value = "";
            return;
        }

        status.textContent = "Preparing your photo…";
        try {
            var bitmap = await createImageBitmap(file);
            var scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
            var canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(bitmap.width * scale));
            canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            bitmap.close();
            var quality = 0.86;
            var photo = canvas.toDataURL("image/jpeg", quality);
            while (photo.length > 850000 && quality > 0.45) {
                quality -= 0.1;
                photo = canvas.toDataURL("image/jpeg", quality);
            }
            if (photo.length > 850000) throw new Error("This image could not be compressed enough. Please choose a smaller photo.");
            var payload = {};
            payload[fieldName] = photo;
            await apiRequest("/api/me/photos", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
            image.src = photo;
            status.textContent = "Photo saved to your profile.";
        } catch (error) {
            status.textContent = error.message || "Unable to save this photo.";
        } finally {
            input.value = "";
        }
    });
}

saveSelectedImage("cover_image_input", "cover_image", "coverPhoto", 1600);
saveSelectedImage("profile_image_input", "profile_image", "profilePhoto", 640);

var addQuizFolderForm = document.getElementById("add_quiz_folder_form");
var newQuizFolderName = document.getElementById("new_quiz_folder_name");
var quizFoldersList = document.getElementById("quiz_folders_ulists");
var gameFolderSelect = document.getElementById("game_folder");

function addGameFolderOption(folderName) {
    var exists = Array.from(gameFolderSelect.options).some(function(option) {
        return option.value === folderName;
    });
    if (exists) return;

    var option = document.createElement("option");
    option.value = folderName;
    option.textContent = folderName;
    gameFolderSelect.insertBefore(option, gameFolderSelect.querySelector('option[value="create_new"]'));
}

gameFolderSelect.addEventListener("change", function() {
    if (gameFolderSelect.value !== "create_new") return;

    var folderName = window.prompt("Enter a name for the new folder:");
    if (!folderName || !folderName.trim()) {
        gameFolderSelect.value = "";
        return;
    }

    folderName = folderName.trim();
    var existingFolder = Array.from(quizFoldersList.querySelectorAll(".quiz_folder_name")).some(function(folder) {
        return folder.textContent.toLowerCase() === folderName.toLowerCase();
    });

    if (existingFolder) {
        window.alert("A folder with that name already exists.");
        gameFolderSelect.value = "";
        return;
    }

    addGameFolderOption(folderName);
    gameFolderSelect.value = folderName;
    newQuizFolderName.value = folderName;
    addQuizFolderForm.requestSubmit();
});

addQuizFolderForm.addEventListener("submit", function(event) {
    event.preventDefault();

    var folderName = newQuizFolderName.value.trim();
    if (!folderName) return;

    var folder = document.createElement("li");
    var icon = document.createElement("div");
    icon.className = "quiz_folder_icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "📁";

    var name = document.createElement("div");
    name.className = "quiz_folder_name";
    name.textContent = folderName;

    folder.append(icon, name);
    quizFoldersList.appendChild(folder);
    addGameFolderOption(folderName);
    addQuizFolderForm.reset();
    newQuizFolderName.focus();
});
