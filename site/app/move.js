// Where "Bring your progress" on the new address lands: a page at the OLD
// address, the only place that can read what was saved there. Anywhere else
// it just opens the app.
if (!CFC.onOldAddress()) {
  location.replace("index.html");
} else {
  const screen = document.getElementById("screen");
  const newApp = "https://www.conditionsforcuriosity.com/app/";
  const page = (headline, copy, actions) => {
    screen.innerHTML = `
      <p class="eyebrow">Our new address</p>
      <div class="center-stack">
        <h1 class="headline">${headline}</h1>
        <p class="body-copy">${copy}</p>
      </div>
      <p class="inline-error" role="alert" id="move-error" hidden></p>
      <div class="actions">${actions}</div>`;
  };

  if (CFC.isInstalledApp()) {
    page(
      "Keep using the app as you are.",
      "Moving from a home-screen icon isn't ready yet.",
      '<a class="link-secondary" href="index.html">Back to the app</a>'
    );
  } else if (!CFC.load().name) {
    page(
      "Nothing saved here.",
      "This browser has no progress at the old address. If you used the app on another device or browser, open it there.",
      `<a class="btn-primary" href="${newApp}">Open the new app</a>`
    );
  } else {
    page(
      "Take your progress with you.",
      "One tap moves what this browser has saved to www.conditionsforcuriosity.com. A copy stays here.",
      `<button type="button" class="btn-primary" id="move-btn">Move my progress</button>
       <a class="link-secondary" href="index.html">Not now</a>`
    );
    CFC.wireMoveButton(document.getElementById("move-btn"), document.getElementById("move-error"));
  }
}
