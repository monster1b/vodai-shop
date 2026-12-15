# Vodai Shop

A Roblox item ID finder with an image scanner, a Saved list, and a page for the VODAI SHOP game and community.

- **Item finder**: search the catalog by item name and/or creator, copy any asset ID in one click, copy all IDs, export CSV. Recent searches have a Clear button.
- **Scan images**: drop in unlimited screenshots. Item names, creator names and ID numbers are read in the browser (nothing is uploaded), then matched to catalog items with a match % for each. Clear one scan or all scans.
- **Saved**: every item in Item finder and Scan images has a **Save** button. The Saved tab lists them as `item name - asset ID` in one box. **Copy all codes** copies the asset IDs only, one per line. Saved items are kept only until the page is reloaded.
- **Vodai Shop details**: the game link, a **Play game** button (opens the Roblox app), **View on Roblox**, and a **Join the community** button.

## Run on your own computer

1. Install Node.js (the LTS version) from nodejs.org
2. Open a terminal inside this folder
3. Run `npm install` and then `npm start`
4. Open http://localhost:8080

## Put it online for free (so friends can visit)

This needs a free GitHub account and a free Render account.

### Step 1: put the files on GitHub

1. Sign up at github.com and click **New repository**. Name it `vodai-shop` and create it.
2. On the new repository page click **uploading an existing file**.
3. Open this project folder on your computer, select everything inside it (`server.js`, `package.json`, `Dockerfile`, `README.md`, and the `public` folder), and drag it all into the GitHub page. Upload the files themselves, not the zip.
4. Click **Commit changes**.

### Step 2: deploy on Render

1. Sign up at render.com using your GitHub account.
2. Click **New** then **Web Service**, and choose your `vodai-shop` repository.
3. Use these settings:
   - Language / Runtime: **Node**
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Instance type: **Free**
4. Click **Deploy**. After a few minutes you get a link ending in `.onrender.com`. Share that link with your friends.

### What to expect on the free plan

- The site goes to sleep after 15 minutes with no visitors. The next visitor waits about a minute while it wakes up.
- Each Render account gets 750 free hours per month.
- Updating the site: change the files on GitHub and Render redeploys it automatically.

## Changing the game or community link

The links are written directly in `public/index.html` inside the "Vodai Shop details" section. Replace the game address (and the number after `placeId=`) or the community share link there.

## If the site looks old after an update

Press **Ctrl+F5**. The footer shows a version label (currently v6). A small notice appears at the bottom if the page files do not all match. In that case upload every file in the `public` folder to GitHub again, together with `server.js`.

## Notes

- Image scanning reads visible text. Roblox has no public reverse-image search, so a picture with no readable text falls back to a describe-and-compare mode that ranks results by visual similarity.
- Unofficial tool, not affiliated with Roblox Corporation.
