(function() {
    var form = document.getElementById("add_quiz_folder_form");
    var input = document.getElementById("new_quiz_folder_name");
    var list = document.getElementById("quiz_folders_ulists");
    var search = document.getElementById("quiz_folder_search");
    var panel = document.getElementById("folder_files_panel");
    var select = document.getElementById("game_folder");
    var folders = [];
    list.replaceChildren();

    function request(url, options) {
        return fetch(url, options || {}).then(function(response) {
            return response.json().then(function(body) {
                if (!response.ok) throw new Error(body.error || "Request failed.");
                return body;
            });
        });
    }

    function render() {
        list.replaceChildren();
        var query = search.value.trim().toLowerCase();
        folders.filter(function(folder) { return folder.name.toLowerCase().includes(query); }).forEach(function(folder) {
            var item = document.createElement("li");
            var button = document.createElement("button");
            button.type = "button";
            button.className = "quiz_folder_button";
            button.dataset.folderId = folder.id;
            button.setAttribute("aria-expanded", "false");
            var icon = document.createElement("span");
            icon.className = "quiz_folder_icon";
            icon.textContent = "📁";
            var name = document.createElement("span");
            name.className = "quiz_folder_name";
            name.textContent = folder.name;
            var visibility = document.createElement("span");
            visibility.className = "quiz_folder_visibility";
            visibility.textContent = folder.is_public ? "Public" : "Private";
            button.append(icon, name, visibility);
            var toggle = document.createElement("button");
            toggle.type = "button";
            toggle.className = "quiz_folder_visibility_toggle";
            toggle.textContent = folder.is_public ? "Make private" : "Make public";
            toggle.setAttribute("aria-label", (folder.is_public ? "Make " + folder.name + " private" : "Make " + folder.name + " public"));
            toggle.addEventListener("click", function(event) {
                event.stopPropagation();
                toggle.disabled = true;
                request("/api/quiz-folders/" + encodeURIComponent(folder.id), {
                    method: "PATCH", headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ isPublic: !folder.is_public })
                }).then(function(result) {
                    Object.assign(folder, result.folder);
                    render();
                    document.getElementById("quiz_folder_status").textContent = folder.name + " is now " + (folder.is_public ? "public." : "private.");
                    if (window.loadPublicFolders) window.loadPublicFolders();
                }).catch(function(error) {
                    document.getElementById("quiz_folder_status").textContent = error.message;
                    toggle.disabled = false;
                });
            });
            var remove = document.createElement("button");
            remove.type = "button";
            remove.className = "quiz_folder_delete_button";
            remove.textContent = "Delete folder";
            remove.setAttribute("aria-label", "Delete " + folder.name);
            remove.addEventListener("click", function(event) {
                event.stopPropagation();
                if (!window.confirm('Delete the folder "' + folder.name + '" and all its files? This cannot be undone.')) return;
                remove.disabled = true;
                request("/api/quiz-folders/" + encodeURIComponent(folder.id), { method: "DELETE" }).then(function() {
                    folders = folders.filter(function(item) { return String(item.id) !== String(folder.id); });
                    if (panel.dataset.folderId === String(folder.id)) panel.hidden = true;
                    document.getElementById("quiz_folder_status").textContent = 'Deleted "' + folder.name + '".';
                    render();
                    if (window.loadPublicFolders) window.loadPublicFolders();
                }).catch(function(error) {
                    document.getElementById("quiz_folder_status").textContent = error.message;
                    remove.disabled = false;
                });
            });
            button.addEventListener("click", function() {
                if (!panel.hidden && panel.dataset.folderId === String(folder.id)) {
                    panel.hidden = true;
                    button.setAttribute("aria-expanded", "false");
                    return;
                }
                document.querySelectorAll(".quiz_folder_button").forEach(function(other) { other.setAttribute("aria-expanded", "false"); });
                button.setAttribute("aria-expanded", "true");
                panel.dataset.folderId = folder.id;
                document.getElementById("folder_files_title").textContent = folder.name;
                var fileList = document.getElementById("folder_files_list");
                fileList.replaceChildren();
                if (!folder.files.length) {
                    var empty = document.createElement("li");
                    empty.textContent = "No files in this folder yet.";
                    fileList.appendChild(empty);
                }
                folder.files.forEach(function(file) {
                    var row = document.createElement("li");
                    var link = document.createElement("a");
                    link.href = "/api/quiz-files/" + encodeURIComponent(file.id);
                    link.textContent = file.name;
                    row.appendChild(link);
                    fileList.appendChild(row);
                });
                panel.hidden = false;
            });
            item.append(button, toggle, remove);
            list.appendChild(item);
        });
        Array.from(select.options).forEach(function(option) {
            if (option.value && option.value !== "create_new") option.remove();
        });
        folders.forEach(function(folder) {
            var option = document.createElement("option");
            option.value = folder.name;
            option.textContent = folder.name;
            option.dataset.folderId = folder.id;
            select.insertBefore(option, select.querySelector('option[value="create_new"]'));
        });
    }

    function load() {
        return request("/api/quiz-folders").then(function(result) {
            folders = result.folders;
            render();
        });
    }

    window.loadQuizFolders = load; // the new screens refresh this list when Profile opens
    document.getElementById("close_folder_files").addEventListener("click", function() { panel.hidden = true; });
    search.addEventListener("input", render);

    // Capture this event so the original demo-only submit handler cannot add a local-only folder.
    form.addEventListener("submit", function(event) {
        event.preventDefault();
        event.stopImmediatePropagation();
        var folderName = input.value.trim();
        if (!folderName) return;
        request("/api/quiz-folders", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
                name: folderName,
                isPublic: document.getElementById("new_quiz_folder_visibility").value === "public"
            })
        }).then(function(result) {
            folders.push(result.folder);
            input.value = "";
            document.getElementById("quiz_folder_status").textContent = "Folder saved.";
            render();
            if (window.loadPublicFolders) window.loadPublicFolders();
        }).catch(function(error) { document.getElementById("quiz_folder_status").textContent = error.message; });
    }, true);

    // Replace the demo prompt handler with database folder creation.
    select.addEventListener("change", function(event) {
        if (select.value !== "create_new") return;
        event.stopImmediatePropagation();
        select.value = "";
        var name = window.prompt("Enter a name for the new folder:");
        if (!name || !name.trim()) return;
        input.value = name.trim();
        form.requestSubmit();
    }, true);

    document.addEventListener("DOMContentLoaded", function() {
        load().catch(function(error) { document.getElementById("quiz_folder_status").textContent = error.message; });
    });
})();
