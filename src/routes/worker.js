'use strict';
const { Router } = require('express');
const auth = require('../middleware/auth');
const upload = require('../middleware/upload');
const c = require('../controllers/workerController');

const h = fn => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const router = Router();

// Registration (public, with file upload)
router.post('/register', upload.array('docs', 8), h(c.register));

// Protected worker routes
const w = Router();
w.use(auth('worker'));
w.post('/availability', h(c.respondAvailability));
w.delete('/availability', h(c.clearAvailability));
w.post('/offers/:id/accept', h(c.acceptOffer));
w.post('/offers/:id/decline', h(c.declineOffer));

router.use('/', w);

module.exports = router;
