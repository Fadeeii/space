// --- DATA MODEL (Mock Data based on NASA/USGS assumptions) ---
const ASTEROID_DATA = {
    name: "Impactor-2025",
    diameter: 150, // meters
    density: 3000, // kg/m^3 (Dense rock)
    velocity: 20, // km/s
    impactTime: new Date("2025-09-06T10:30:00Z"),
    probability: 0.00002, // 1 in 50,000
    
    // Physical data 
    age: "4.5 Billion Years (Primitive Chondrite)",
    composition: "Stony (S-Type)",
    history: "Discovered Jan 2025, Apollo group orbit.",

    // Derived properties (calculated in JS)
    get mass() {
        // Volume of sphere * density
        const radius = this.diameter / 2;
        return (4/3) * Math.PI * Math.pow(radius, 3) * this.density; // kg
    },
    get kineticEnergy() {
        // KE = 0.5 * m * v^2. Convert v to m/s (20 km/s = 20000 m/s)
        const v_mps = this.velocity * 1000;
        return 0.5 * this.mass * Math.pow(v_mps, 2); // Joules
    },
    get tntEquivalent() {
        // 1 Megaton TNT = 4.184 * 10^15 Joules
        return this.kineticEnergy / 4.184e15; // Megatons TNT
    }
};

// --- GLOBAL VARIABLES FOR THREE.JS ---
let scene, camera, renderer, earth, earthGlow, asteroid, trajectoryLine, stars;
let impactMarker = null; 
let isDragging = false;
let previousMousePosition = { x: 0, y: 0 };
const EARTH_RADIUS = 10; // Scaling unit for visualization

// --- MATH AND PHYSICS FUNCTIONS ---

/**
 * Converts Latitude/Longitude to 3D Cartesian coordinates on a sphere.
 * @param {number} lat - Latitude in degrees.
 * @param {number} lon - Longitude in degrees.
 * @param {number} radius - Radius of the sphere.
 * @returns {THREE.Vector3} Cartesian coordinates.
 */
function latLonToVector3(lat, lon, radius) {
    const latRad = lat * (Math.PI / 180);
    const lonRad = lon * (Math.PI / 180);
    // Standard spherical to Cartesian conversion
    const x = radius * Math.cos(latRad) * Math.cos(lonRad);
    const y = radius * Math.sin(latRad);
    const z = radius * Math.cos(latRad) * Math.sin(lonRad);
    // Swapping X and Z for Three.js common world coordinates (Y-axis is up)
    return new THREE.Vector3(x, y, z);
}

/**
 * Calculates the severe damage blast radius (in km) from the impact energy (Megatons).
 * Formula: R_blast = C * E^(1/3), where C ≈ 10 km/MT^(1/3) for severe residential damage.
 * @param {number} energyMt - Kinetic energy in Megatons of TNT.
 * @returns {number} Estimated severe damage radius (km).
 */
function calculateBlastRadius(energyMt) {
    const SCALING_CONSTANT_C = 10; 
    const radius = SCALING_CONSTANT_C * Math.pow(energyMt, 1/3);
    return radius; 
}

/**
 * Calculates the remaining kinetic energy based on the chosen mitigation strategy.
 * @param {string} strategy - 'none', 'deflection' (Kinetic Impactor), or 'nuclear' (Ablation).
 * @param {number} initialEnergyMt - The initial impact energy in Megatons.
 * @returns {{remainingEnergyMt: number, message: string}}
 */
function calculateMitigation(strategy, initialEnergyMt) {
    let reductionFactor = 1.0;
    let message = "No deflection attempt was made. Calculating direct impact.";

    switch (strategy) {
        case 'deflection': // Kinetic Impactor (DART-like mission)
            // Assumes a successful orbital nudge
            reductionFactor = 0.20; // 80% reduction in impact severity
            message = "Kinetic Impactor: Success! Achieved 80% reduction in impact severity through orbital change.";
            break;
        case 'nuclear': // Nuclear Ablation
            // Assumes an optimal outcome from controlled surface vaporization
            reductionFactor = 0.05; // 95% reduction in impact severity
            message = "Nuclear Ablation: Optimal Outcome! Achieved 95% reduction in impact severity.";
            break;
        case 'none':
        default:
            reductionFactor = 1.0; 
            message = "No mitigation strategy applied. Direct impact scenario calculation.";
            break;
    }

    const remainingEnergyMt = initialEnergyMt * reductionFactor;
    return { remainingEnergyMt, message };
}


// --- SIMULATION LOGIC ---

function runImpactSimulation() {
    // 1. Get user input for target location and strategy
    const locationInput = document.getElementById('impact-location').value;
    const strategy = document.getElementById('mitigation-strategy').value;
    const parts = locationInput.split(',').map(p => parseFloat(p.trim()));
    
    if (parts.length !== 2 || isNaN(parts[0]) || isNaN(parts[1])) {
        showCustomMessage("Input Error: Invalid location format. Please use 'Latitude, Longitude' (e.g., 30.0, -95.0).");
        return;
    }
    
    const [latitude, longitude] = parts;
    const initialEnergyMt = ASTEROID_DATA.tntEquivalent;
    
    // 2. Calculate Mitigation Effect
    const { remainingEnergyMt, message } = calculateMitigation(strategy, initialEnergyMt);
    
    // 3. Calculate Consequences (based on remaining energy)
    const blastRadiusKm = calculateBlastRadius(remainingEnergyMt);

    // 4. Update UI Display
    document.getElementById('data-intensity').innerText = `${remainingEnergyMt.toFixed(2)} MT`;
    document.getElementById('data-blast-radius').innerText = `${blastRadiusKm.toFixed(0)} km`;
    document.getElementById('mitigation-result').innerText = message;
    
    document.getElementById('status-display').innerText = `Simulation Run: ${strategy === 'none' ? 'Direct Hit' : 'Mitigated'}`;
    
    // 5. Update 3D Visualization
    if (blastRadiusKm < 5 && strategy !== 'none') {
        // Negligible impact for successful mitigation
        if (impactMarker) {
            earth.remove(impactMarker);
            impactMarker = null;
        }
        showCustomMessage(`Mitigation Success! ${message} Residual impact is negligible.`);
    } else {
        visualizeImpact(latitude, longitude, blastRadiusKm);
        showCustomMessage(`Simulation Complete: Estimated severe damage radius is ${blastRadiusKm.toFixed(0)} km.`);
    }
}

/**
 * Creates or updates the visual impact marker on the Earth model.
 */
function visualizeImpact(lat, lon, blastRadiusKm) {
    if (impactMarker) {
        if (earth.children.includes(impactMarker)) {
            earth.remove(impactMarker);
        }
        impactMarker.geometry.dispose();
        impactMarker.material.dispose();
    }

    // Convert real-world radius (6371 km) to visualization scale (EARTH_RADIUS = 10)
    const EARTH_REAL_RADIUS_KM = 6371;
    const scaledRadius = EARTH_RADIUS * (blastRadiusKm / EARTH_REAL_RADIUS_KM);
    
    const geometry = new THREE.CircleGeometry(scaledRadius, 32);
    const material = new THREE.MeshBasicMaterial({ 
        color: 0xff3366, // Danger red/pink
        transparent: true, 
        opacity: 0.8,
        side: THREE.DoubleSide
    });
    impactMarker = new THREE.Mesh(geometry, material);

    // Position and orient the marker
    const position = latLonToVector3(lat, lon, EARTH_RADIUS + 0.02); 
    impactMarker.position.copy(position);
    impactMarker.lookAt(new THREE.Vector3(0, 0, 0)); 
    impactMarker.rotateX(Math.PI / 2); 

    earth.add(impactMarker);
}

// --- UI DATA POPULATION ---
function populateInitialData() {
    // Tracking Data
    document.getElementById('data-size').innerText = `${ASTEROID_DATA.diameter} m`;
    document.getElementById('data-speed').innerText = `${ASTEROID_DATA.velocity} km/s`;
    document.getElementById('data-probability').innerText = `${(ASTEROID_DATA.probability * 100).toFixed(4)} %`;
    
    // Auxiliary Physical Data
    // Convert mass from kg to Billion kg for readability
    document.getElementById('data-mass').innerText = `${(ASTEROID_DATA.mass / 1e9).toFixed(1)} Billion kg`;
    document.getElementById('data-age').innerText = ASTEROID_DATA.age;
    document.getElementById('data-composition').innerText = ASTEROID_DATA.composition;

    // Countdown timer simulation
    const updateTime = () => {
        const now = new Date();
        const diffMs = ASTEROID_DATA.impactTime.getTime() - now.getTime();
        
        if (diffMs < 0) {
            document.getElementById('data-time').innerText = "IMPACTED!";
            document.getElementById('status-display').innerText = "Scenario Complete";
            return;
        }
        
        const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
        const hours = Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
        const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
        
        document.getElementById('data-time').innerText = `${days}d ${hours}h ${minutes}m`;
        requestAnimationFrame(updateTime);
    };
    updateTime();
}

// --- THREE.JS 3D VISUALIZATION SETUP ---

function init3D() {
    const container = document.getElementById('visualization-container');
    const canvas = document.getElementById('three-canvas');
    
    // Scene Setup with space black background
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000510); // Very dark blue-black space
    
    // Camera Setup - Crucial for visual proportion
    camera = new THREE.PerspectiveCamera(
        60, 
        container.clientWidth / container.clientHeight,
        0.1, 
        1000
    );
    camera.position.z = EARTH_RADIUS * 3; 
    
    // Renderer Setup
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(window.devicePixelRatio);
    
    // Create starfield background
    createStarfield();
    
    // Lighting setup for realistic Earth
    const ambientLight = new THREE.AmbientLight(0x404040, 1.5);
    scene.add(ambientLight);
    
    // Main directional light (sun) from the right side
    const sunLight = new THREE.DirectionalLight(0xffffff, 2.5);
    sunLight.position.set(30, 15, 10);
    scene.add(sunLight);
    
    // Subtle fill light from opposite side
    const fillLight = new THREE.DirectionalLight(0x8888ff, 0.3);
    fillLight.position.set(-20, -10, -5);
    scene.add(fillLight);

    // Create improved Earth with better colors and atmosphere
    createImprovedEarth();

    // Asteroid Model with glow effect
    const asteroidGeometry = new THREE.SphereGeometry(0.4, 16, 16);
    const asteroidMaterial = new THREE.MeshStandardMaterial({ 
        color: 0xff6a00,
        emissive: 0xff3300,
        emissiveIntensity: 0.5,
        roughness: 0.8,
        metalness: 0.2
    });
    asteroid = new THREE.Mesh(asteroidGeometry, asteroidMaterial);
    scene.add(asteroid);
    
    // Add glow to asteroid
    const asteroidGlowGeometry = new THREE.SphereGeometry(0.5, 16, 16);
    const asteroidGlowMaterial = new THREE.MeshBasicMaterial({
        color: 0xff6600,
        transparent: true,
        opacity: 0.3
    });
    const asteroidGlow = new THREE.Mesh(asteroidGlowGeometry, asteroidGlowMaterial);
    asteroid.add(asteroidGlow);
    
    // Trajectory Path with glow
    const points = [];
    const pathLength = 50;
    for (let i = 0; i <= 100; i++) {
        const t = i / 100;
        const x = pathLength * (1 - t) * 0.5 + 0.1;
        const y = pathLength * (1 - t) * 0.5 * Math.sin(t * Math.PI / 4) + 2;
        const z = pathLength * (1 - t) * 0.8;
        points.push(new THREE.Vector3(x - 5, y - 5, z - 30));
    }
    points.push(new THREE.Vector3(0, 0, 0));
    const curve = new THREE.CatmullRomCurve3(points);

    const trajectoryGeometry = new THREE.TubeGeometry(curve, 100, 0.08, 8, false);
    const trajectoryMaterial = new THREE.MeshBasicMaterial({ 
        color: 0x00ffc8, 
        opacity: 0.7, 
        transparent: true
    });
    trajectoryLine = new THREE.Mesh(trajectoryGeometry, trajectoryMaterial);
    scene.add(trajectoryLine);
    
    // Event Listeners for Interaction
    window.addEventListener('resize', onWindowResize, false);
    canvas.addEventListener('mousedown', onMouseDown, false);
    canvas.addEventListener('mousemove', onMouseMove, false);
    canvas.addEventListener('mouseup', onMouseUp, false);
    canvas.addEventListener('mouseleave', onMouseUp, false);
}

/**
 * Creates a starfield background
 */
function createStarfield() {
    const starsGeometry = new THREE.BufferGeometry();
    const starsMaterial = new THREE.PointsMaterial({
        color: 0xffffff,
        size: 0.7,
        transparent: true,
        opacity: 0.8
    });

    const starsVertices = [];
    for (let i = 0; i < 3000; i++) {
        const x = (Math.random() - 0.5) * 2000;
        const y = (Math.random() - 0.5) * 2000;
        const z = (Math.random() - 0.5) * 2000;
        starsVertices.push(x, y, z);
    }

    starsGeometry.setAttribute('position', 
        new THREE.Float32BufferAttribute(starsVertices, 3));
    stars = new THREE.Points(starsGeometry, starsMaterial);
    scene.add(stars);
}

/**
 * Creates an improved Earth with atmosphere and better textures
 */
function createImprovedEarth() {
    const earthGeometry = new THREE.SphereGeometry(EARTH_RADIUS, 64, 64);
    
    // Create a canvas texture for Earth
    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d');
    
    // Ocean blue base
    ctx.fillStyle = '#0a4d8f';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    
    // Add continents with green
    ctx.fillStyle = '#1a8a4d';
    // North America
    ctx.fillRect(100, 200, 400, 300);
    ctx.fillRect(200, 150, 250, 200);
    // South America
    ctx.fillRect(400, 500, 200, 350);
    // Africa
    ctx.fillRect(950, 400, 300, 400);
    // Europe
    ctx.fillRect(950, 200, 200, 150);
    // Asia
    ctx.fillRect(1150, 150, 600, 400);
    // Australia
    ctx.fillRect(1500, 650, 250, 200);
    
    // Add ice caps (white)
    ctx.fillStyle = '#e8f4f8';
    ctx.fillRect(0, 0, canvas.width, 80); // North pole
    ctx.fillRect(0, canvas.height - 80, canvas.width, 80); // South pole
    
    // Add some clouds
    ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
    for (let i = 0; i < 50; i++) {
        const x = Math.random() * canvas.width;
        const y = Math.random() * canvas.height;
        const radius = Math.random() * 100 + 50;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
    }
    
    const texture = new THREE.CanvasTexture(canvas);
    
    const earthMaterial = new THREE.MeshPhongMaterial({ 
        map: texture,
        specular: 0x333333,
        shininess: 15,
        bumpScale: 0.3
    });
    
    earth = new THREE.Mesh(earthGeometry, earthMaterial);
    scene.add(earth);
    
    // Add atmosphere glow
    const atmosphereGeometry = new THREE.SphereGeometry(EARTH_RADIUS * 1.15, 64, 64);
    const atmosphereMaterial = new THREE.MeshBasicMaterial({
        color: 0x4da6ff,
        transparent: true,
        opacity: 0.15,
        side: THREE.BackSide
    });
    earthGlow = new THREE.Mesh(atmosphereGeometry, atmosphereMaterial);
    scene.add(earthGlow);
}

/**
 * Ensures the camera aspect ratio and renderer size match the container size.
 */
function onWindowResize() {
    const container = document.getElementById('visualization-container');
    const width = container.clientWidth;
    const height = container.clientHeight;
    
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
}

// Mouse Controls for 3D View Rotation
function onMouseDown(event) {
    isDragging = true;
    previousMousePosition.x = event.clientX;
    previousMousePosition.y = event.clientY;
}

function onMouseMove(event) {
    if (!isDragging) return;

    const deltaX = event.clientX - previousMousePosition.x;
    const deltaY = event.clientY - previousMousePosition.y;
    previousMousePosition.x = event.clientX;
    previousMousePosition.y = event.clientY;

    // Rotate Earth and atmosphere together
    earth.rotation.y += deltaX * 0.005;
    earth.rotation.x += deltaY * 0.005;
    earthGlow.rotation.y += deltaX * 0.005;
    earthGlow.rotation.x += deltaY * 0.005;
    trajectoryLine.rotation.y += deltaX * 0.005;
    trajectoryLine.rotation.x += deltaY * 0.005;
}

function onMouseUp() {
    isDragging = false;
}

// Animation Loop
function animate() {
    requestAnimationFrame(animate);

    // Slow rotation of Earth
    if (!isDragging) {
        earth.rotation.y += 0.001;
        earthGlow.rotation.y += 0.001;
    }
    
    // Gentle rotation of stars
    stars.rotation.y += 0.0001;
    
    // Simulate Asteroid Movement
    const currentTime = new Date().getTime();
    const impactTimeMs = ASTEROID_DATA.impactTime.getTime();
    
    let progress = 1 - (impactTimeMs - currentTime) / (ASTEROID_DATA.impactTime.getTime() - new Date("2025-01-01T00:00:00Z").getTime());
    progress = Math.max(0, Math.min(1, progress));

    const position = trajectoryLine.geometry.parameters.path.getPoint(progress);
    asteroid.position.copy(position);

    renderer.render(scene, camera);
}

// Global function for showing custom messages
window.showCustomMessage = (text) => {
    const messageBox = document.getElementById('message-box');
    document.getElementById('message-text').innerText = text;
    messageBox.classList.remove('hidden');
};

// --- INITIALIZATION ---
window.onload = function() {
    populateInitialData();
    init3D();
    animate();
    
    // Set status to operational
    document.getElementById('status-display').innerText = "System Operational";
    
    // Call resize immediately to ensure correct initial sizing
    onWindowResize();

    // Attach simulation function to the button
    document.getElementById('run-simulation-btn').addEventListener('click', runImpactSimulation);
};