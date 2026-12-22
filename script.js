(function(){
  'use strict';

  /* ---------- Config ---------- */
  var MAX_FILE_BYTES = 8 * 1024 * 1024; // 8MB
  var ALLOWED_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
  var TEMPLATE_SRC = 'assets/id-template.jpg';

  // Coordinates measured directly off THIS template (1012 x 1536 px original).
  var TEMPLATE_W = 1012;
  var TEMPLATE_H = 1536;

  // Photo area aligned to the actual empty circular frame in assets/id-template.jpg.
  // Keep a small margin so the decorative black/magenta ring remains visible.
  var PHOTO_CIRCLE = { cx: 290, cy: 915, rx: 230, ry:255 };
  var BUILDER_ID_BOX = { x: 583, y: 685, w: 364, h: 95 };
  // Each field's writable slot: the vertical gap between the label's
  // bottom edge and the dashed rule below it (measured directly off the
  // template via pixel analysis), plus the line's x-range/width.
  var NAME_SLOT = { x: 680, labelBottom: 875, lineY: 935, maxWidth: 300, yOffset: 10 };
  var ROLE_SLOT = { x: 680, labelBottom: 1028, lineY: 1085, maxWidth: 300, yOffset: 10 };
  var TEAM_SLOT = { x: 680, labelBottom: 1169, lineY: 1222, maxWidth: 300, yOffset: 10 };

  /* ---------- Elements ---------- */
  var scrollBtn = document.getElementById('scrollToForm');
  var formSection = document.getElementById('form-section');
  var idForm = document.getElementById('idForm');

  var uploadBox = document.getElementById('uploadBox');
  var photoInput = document.getElementById('photoInput');
  var uploadEmpty = document.getElementById('uploadEmpty');
  var uploadPreview = document.getElementById('uploadPreview');
  var previewImg = document.getElementById('previewImg');
  var replaceBtn = document.getElementById('replaceBtn');

  var nameInput = document.getElementById('nameInput');
  var roleInput = document.getElementById('roleInput');
  var teamInput = document.getElementById('teamInput');

  var errPhoto = document.getElementById('err-photo');
  var errName = document.getElementById('err-name');
  var errRole = document.getElementById('err-role');
  var errTeam = document.getElementById('err-team');

  var resultSection = document.getElementById('result-section');
  var idCanvas = document.getElementById('idCanvas');
  var ctx = idCanvas.getContext('2d');

  var downloadBtn = document.getElementById('downloadBtn');
  var printBtn = document.getElementById('printBtn');
  var againBtn = document.getElementById('againBtn');
  var toast = document.getElementById('toast');

  var photoDataUrl = null;   // in-memory only, never sent anywhere
  var templateImg = null;    // cached loaded template
  var lastRenderState = null;

  idCanvas.width = TEMPLATE_W;
  idCanvas.height = TEMPLATE_H;

  /* ---------- Helpers ---------- */

  function showToast(msg){
    toast.textContent = msg;
    toast.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function(){ toast.classList.remove('show'); }, 2600);
  }

  function cleanInput(str, maxLen){
    var cleaned = String(str || '')
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim()
      .replace(/\s+/g, ' ');
    return cleaned.slice(0, maxLen);
  }

  function generateBuilderId(){
    var n = Math.floor(1000 + Math.random() * 9000);
    return '#HH-GOA-' + n;
  }

  function setError(el, msg){ el.textContent = msg || ''; }
  function clearErrors(){
    setError(errPhoto, ''); setError(errName, '');
    setError(errRole, ''); setError(errTeam, '');
  }

  function loadImage(src){
    return new Promise(function(resolve, reject){
      var img = new Image();
      img.onload = function(){ resolve(img); };
      img.onerror = function(){ reject(new Error('Failed to load image: ' + src)); };
      img.src = src;
    });
  }

  // Canvas text does not wait for Google Fonts automatically. Wait for the
  // exact weights we use before drawing so NAME / ROLE / TEAM never disappear
  // or render with inconsistent fallback metrics on a fast/mobile connection.
  function waitForFonts(){
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    return Promise.all([
      document.fonts.load('700 30px Kalam'),
      document.fonts.load('700 28px Kalam'),
      document.fonts.load('700 40px Anton')
    ]).then(function(){ return document.fonts.ready; }).catch(function(){});
  }

  // Shrinks text to fit maxWidth by stepping the font size down.
  function fitText(ctx, text, maxWidth, startSize, fontFamily, weight){
    var size = startSize;
    weight = weight || '700';
    while (size > 14){
      ctx.font = weight + ' ' + size + 'px ' + fontFamily;
      if (ctx.measureText(text).width <= maxWidth) break;
      size -= 2;
    }
    return size;
  }

  /* ---------- Landing scroll ---------- */
  scrollBtn.addEventListener('click', function(){
    formSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  /* ---------- Photo upload ---------- */
  uploadBox.addEventListener('click', function(){ photoInput.click(); });
  uploadBox.addEventListener('keydown', function(e){
    if (e.key === 'Enter' || e.key === ' '){ e.preventDefault(); photoInput.click(); }
  });
  replaceBtn.addEventListener('click', function(e){
    e.stopPropagation();
    photoInput.value = '';
    photoInput.click();
  });

  photoInput.addEventListener('change', function(){
    var file = photoInput.files && photoInput.files[0];
    if (!file) return;
    handleFile(file);
  });

  ['dragover'].forEach(function(evt){
    uploadBox.addEventListener(evt, function(e){
      e.preventDefault();
      uploadBox.style.background = '#fffaf0';
    });
  });
  ['dragleave', 'drop'].forEach(function(evt){
    uploadBox.addEventListener(evt, function(e){
      e.preventDefault();
      uploadBox.style.background = '';
    });
  });
  uploadBox.addEventListener('drop', function(e){
    var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleFile(file);
  });

  function handleFile(file){
    setError(errPhoto, '');

    if (ALLOWED_TYPES.indexOf(file.type) === -1){
      setError(errPhoto, 'Please upload a JPG, PNG, or WebP image.');
      return;
    }
    if (file.size > MAX_FILE_BYTES){
      setError(errPhoto, 'Image is too large — please choose a file under 8MB.');
      return;
    }

    var reader = new FileReader();
    reader.onload = function(e){
      var img = new Image();
      img.onload = function(){
        // Re-decode through a canvas: strips any non-image payload / metadata,
        // normalizes to a clean data URL, all client-side.
        var canvas = document.createElement('canvas');
        var MAX_DIM = 1200;
        var scale = Math.min(1, MAX_DIM / Math.max(img.width, img.height));
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        var cctx = canvas.getContext('2d');
        cctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        photoDataUrl = canvas.toDataURL('image/jpeg', 0.92);

        previewImg.src = photoDataUrl;
        uploadEmpty.hidden = true;
        uploadPreview.hidden = false;
      };
      img.onerror = function(){
        setError(errPhoto, 'That file could not be read as an image. Try another one.');
      };
      img.src = e.target.result;
    };
    reader.onerror = function(){
      setError(errPhoto, 'Could not read that file — please try again.');
    };
    reader.readAsDataURL(file);
  }

  /* ---------- Form submit ---------- */
  idForm.addEventListener('submit', function(e){
    e.preventDefault();
    clearErrors();

    var name = cleanInput(nameInput.value, 40);
    var role = cleanInput(roleInput.value, 30);
    var team = cleanInput(teamInput.value, 30);

    var valid = true;
    if (!photoDataUrl){ setError(errPhoto, 'Please upload your photo.'); valid = false; }
    if (!name){ setError(errName, 'Please enter your name.'); valid = false; }
    if (!role){ setError(errRole, 'Please enter your role.'); valid = false; }
    if (!team){ setError(errTeam, 'Please enter your team name.'); valid = false; }

    if (!valid){
      var firstError = document.querySelector('.error-msg:not(:empty)');
      if (firstError) firstError.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    var builderId = generateBuilderId();
    renderCard({ name: name, role: role, team: team, builderId: builderId, photo: photoDataUrl })
      .then(function(){
        resultSection.hidden = false;
        resultSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      })
      .catch(function(err){
        console.error(err);
        showToast('Something went wrong generating your ID. Please try again.');
      });
  });

  /* ---------- Draw the card on canvas ---------- */
  function renderCard(data){
    lastRenderState = data;

    var templateReady = templateImg ? Promise.resolve(templateImg) : loadImage(TEMPLATE_SRC).then(function(img){
      templateImg = img;
      return img;
    });

    return Promise.all([templateReady, loadImage(data.photo), waitForFonts()]).then(function(results){
      var template = results[0];
      var photo = results[1];

      ctx.clearRect(0, 0, idCanvas.width, idCanvas.height);

      // 1. background template
      ctx.drawImage(template, 0, 0, TEMPLATE_W, TEMPLATE_H);

      // 2. User photo: cover-fit and clip exactly to the circular photo area.
      // The crop is deliberately face-friendly: about 40% down the source
      // image is placed at the circle centre, which works much better for
      // normal portrait/selfie photos than a mathematical centre crop.
        ctx.save();
        ctx.beginPath();

        ctx.ellipse(
            PHOTO_CIRCLE.cx,
            PHOTO_CIRCLE.cy,
            PHOTO_CIRCLE.rx,
            PHOTO_CIRCLE.ry,
            0,
            0,
            Math.PI * 2
        );

        ctx.clip();

        var scale = Math.max(
            (PHOTO_CIRCLE.rx * 2) / photo.width,
            (PHOTO_CIRCLE.ry * 2) / photo.height
        );

        var w = photo.width * scale;
        var h = photo.height * scale;

        var dx = PHOTO_CIRCLE.cx - w / 2;
        var dy = PHOTO_CIRCLE.cy - h / 2;

        ctx.drawImage(photo, dx, dy, w, h);

        ctx.restore();

      // 3. Builder ID (centered in its box)
      ctx.fillStyle = '#000000';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      var idFontSize = fitText(ctx, data.builderId, BUILDER_ID_BOX.w - 30, 40, 'Anton, sans-serif');
      ctx.font = idFontSize + 'px Anton, sans-serif';
      ctx.fillText(
        data.builderId,
        BUILDER_ID_BOX.x + BUILDER_ID_BOX.w / 2,
        BUILDER_ID_BOX.y + BUILDER_ID_BOX.h / 2
      );

      // 4. Name / Role / Team — each drawn into its own vertical "slot"
      // (the gap between the field's label and the dashed rule below it,
      // measured directly off the template). Using textBaseline:'top' and
      // sizing/positioning purely from that slot's height means the text
      // is guaranteed to clear the label above and the line below,
      // regardless of the exact vertical metrics of whichever font
      // actually loads in the browser.
      ctx.textAlign = 'left';
      ctx.fillStyle = '#2a2118';

      function drawInSlot(text, slot, maxStartSize){
        if (!text) return;

        // Keep the user's value visually centred in the writable band.
        // Using middle baseline avoids font-metric differences pushing text
        // below the dashed rule on some Android browsers.
        var top = slot.labelBottom + 2;
        var bottom = slot.lineY - 12;
        var centerY = (top + bottom) / 2 + (slot.yOffset || 0);
        var maxHeight = bottom - top;

        var size = maxStartSize;
        while (size > 14){
          ctx.font = '700 ' + size + 'px Kalam, sans-serif';
          var metrics = ctx.measureText(text);
          var measuredHeight = (metrics.actualBoundingBoxAscent || size * 0.75) +
                               (metrics.actualBoundingBoxDescent || size * 0.25);
          if (metrics.width <= slot.maxWidth && measuredHeight <= maxHeight) break;
          size -= 1;
        }

        ctx.font = '700 ' + size + 'px Kalam, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#2a2118';
        ctx.fillText(text, slot.x, centerY);
      }

      drawInSlot(data.name, NAME_SLOT, 32);
      drawInSlot(data.role, ROLE_SLOT, 32);
      drawInSlot(data.team, TEAM_SLOT, 32);

      return true;
    });
  }

  /* ---------- Download as PNG ---------- */
  downloadBtn.addEventListener('click', function(){
    if (!lastRenderState){
      showToast('Generate your ID first.');
      return;
    }
    var link = document.createElement('a');
    var safeName = (lastRenderState.name || 'builder').replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'builder';
    link.download = 'hacker-house-goa-2026-' + safeName + '.png';
    link.href = idCanvas.toDataURL('image/png');
    link.click();
    showToast('ID downloaded! See you in Goa 🌴');
  });

  /* ---------- Print ---------- */
  printBtn.addEventListener('click', function(){
    window.print();
  });

  /* ---------- Make another ---------- */
  againBtn.addEventListener('click', function(){
    resultSection.hidden = true;
    formSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  /* ---------- Preload template in the background for a snappier first generate ---------- */
  loadImage(TEMPLATE_SRC).then(function(img){ templateImg = img; }).catch(function(){ /* will retry on submit */ });

})();
