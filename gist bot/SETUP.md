# Gist: setup

## 1. Upload to GitHub
New repository named `gist`. "Add file" > "Upload files": upload `package.json`, `index.js`, `brief.js`, `env.example`, `SETUP.md`.
All five are new files. They hold no passwords or messages, so a public repository is fine. Never upload `.env` or the `auth` and `data` folders.

## 2. Get a Gemini API key
Create one at https://aistudio.google.com/apikey.
On the free tier Google may use what you send to improve its products, and this bot sends other students' messages. Read the terms first.

## 3. Create the server
Sign up for Oracle Cloud Free Tier. Create a compute instance with the Ubuntu image and an "Always Free eligible" shape.
Download the SSH private key when offered. Connect with an SSH app (on Android, Termius works): user `ubuntu`, the server's public IP, and that key.

## 4. Install (paste into the server)
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt-get install -y nodejs git
    git clone https://github.com/YOUR_USERNAME/gist.git
    cd gist
    npm install
    cp env.example .env
    nano .env

Fill in the values. Numbers are digits only, starting 234, without the leading 0.
Save with Ctrl+O, Enter, then Ctrl+X.

## 5. Pair the bot
    npm start

A pairing code appears. On the bot's WhatsApp account: Linked devices > Link a device > Link with phone number instead. Enter the code.
When you see "Connected. Watching: ...", press Ctrl+C.

## 6. Keep it running
    sudo npm install -g pm2
    pm2 start npm --name gist -- start
    pm2 save
    pm2 startup

The last command prints one more line. Copy and run it.
To see what the bot is doing: `pm2 logs gist`

## 7. Use it
From your main number, message the bot: `help`, `brief`, `week`, `status`, or any question.

## Updating later
    cd gist && git pull && npm install && pm2 restart gist
