/**
 * Seed menu items for a cafe by name (e.g. "Sip and Kush").
 * Usage from server/: node src/scripts/seedCafeMenu.js
 * Uses MONGODB_URI from .env (or set it when running).
 * Optionally set CAFE_NAME to match a different restaurant (default: "Sip and Kush").
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';

const CAFE_NAME = process.env.CAFE_NAME || 'Sip & Kush';

const CAFE_ITEMS = [
  // Hot Coffee
  { category: 'Hot Coffee', name: 'Espresso', description: 'Single shot', price: 80, prepTime: 5 },
  { category: 'Hot Coffee', name: 'Americano', description: 'Double shot with hot water', price: 120, prepTime: 5 },
  { category: 'Hot Coffee', name: 'Cappuccino', description: 'Espresso with steamed milk and foam', price: 180, prepTime: 7 },
  { category: 'Hot Coffee', name: 'Latte', description: 'Espresso with steamed milk', price: 200, prepTime: 7 },
  { category: 'Hot Coffee', name: 'Flat White', description: 'Ristretto with microfoam', price: 220, prepTime: 7 },
  { category: 'Hot Coffee', name: 'Mocha', description: 'Chocolate and espresso with milk', price: 220, prepTime: 8 },
  { category: 'Hot Coffee', name: 'South Indian Filter Coffee', description: 'Traditional decoction with milk', price: 100, prepTime: 10 },
  // Cold Coffee
  { category: 'Cold Coffee', name: 'Iced Americano', description: 'Double shot over ice', price: 140, prepTime: 5 },
  { category: 'Cold Coffee', name: 'Iced Cappuccino', description: 'Espresso with cold milk and foam', price: 200, prepTime: 6 },
  { category: 'Cold Coffee', name: 'Iced Latte', description: 'Espresso with cold milk over ice', price: 220, prepTime: 6 },
  { category: 'Cold Coffee', name: 'Cold Brew', description: 'Slow-steeped, smooth and less acidic', price: 180, prepTime: 2 },
  { category: 'Cold Coffee', name: 'Frappé', description: 'Blended iced coffee', price: 240, prepTime: 8 },
  // Tea
  { category: 'Tea', name: 'Masala Chai', description: 'Spiced tea with milk', price: 80, prepTime: 8 },
  { category: 'Tea', name: 'Green Tea', description: 'Jasmine or plain', price: 100, prepTime: 5 },
  { category: 'Tea', name: 'Earl Grey', description: 'Bergamot black tea', price: 120, prepTime: 5 },
  { category: 'Tea', name: 'Iced Tea', description: 'Lemon or peach', price: 120, prepTime: 5 },
  // Breakfast
  { category: 'Breakfast', name: 'Avocado Toast', description: 'Sourdough, mashed avocado, cherry tomatoes, feta', price: 280, prepTime: 12 },
  { category: 'Breakfast', name: 'Eggs Benedict', description: 'Poached eggs, hollandaise, English muffin', price: 320, prepTime: 15 },
  { category: 'Breakfast', name: 'Pancakes', description: 'Stack of 3 with maple syrup and butter', price: 220, prepTime: 12 },
  { category: 'Breakfast', name: 'Omelette', description: '3-egg with cheese and herbs', price: 200, prepTime: 10 },
  // Pastries
  { category: 'Pastries', name: 'Croissant', description: 'Plain butter croissant', price: 120, prepTime: 2 },
  { category: 'Pastries', name: 'Almond Croissant', description: 'Filled with almond cream', price: 180, prepTime: 2 },
  { category: 'Pastries', name: 'Chocolate Danish', description: 'Flaky pastry with chocolate', price: 160, prepTime: 2 },
  { category: 'Pastries', name: 'Blueberry Muffin', description: 'Fresh baked daily', price: 140, prepTime: 2 },
  { category: 'Pastries', name: 'Brownie', description: 'Walnut fudge brownie', price: 150, prepTime: 2 },
  // Cold Drinks
  { category: 'Cold Drinks', name: 'Fresh Orange Juice', description: 'Freshly squeezed', price: 150, prepTime: 5 },
  { category: 'Cold Drinks', name: 'Watermelon Cooler', description: 'Blended watermelon, mint', price: 160, prepTime: 6 },
  { category: 'Cold Drinks', name: 'Lemonade', description: 'House-made, optional mint', price: 100, prepTime: 3 },
  { category: 'Cold Drinks', name: 'Iced Chocolate', description: 'Belgian chocolate, cold milk', price: 200, prepTime: 5 },
  // Pizza
  { category: 'Pizza', name: 'Margherita', description: 'Tomato, mozzarella, basil', price: 299, prepTime: 18 },
  { category: 'Pizza', name: 'Pepperoni', description: 'Spicy pepperoni, cheese', price: 349, prepTime: 18, isVeg: false },
  { category: 'Pizza', name: 'Veggie Supreme', description: 'Bell peppers, olives, onions, corn, cheese', price: 329, prepTime: 18 },
  { category: 'Pizza', name: 'BBQ Chicken', description: 'BBQ sauce, chicken, red onion', price: 379, prepTime: 20, isVeg: false },
  { category: 'Pizza', name: 'Four Cheese', description: 'Mozzarella, cheddar, parmesan, feta', price: 349, prepTime: 18 },
  { category: 'Pizza', name: 'Paneer Tikka', description: 'Tandoori paneer, onions, capsicum', price: 339, prepTime: 20 },
  // Pasta
  { category: 'Pasta', name: 'Spaghetti Aglio e Olio', description: 'Garlic, olive oil, chilli flakes', price: 249, prepTime: 12 },
  { category: 'Pasta', name: 'Penne Arrabbiata', description: 'Spicy tomato sauce', price: 259, prepTime: 12 },
  { category: 'Pasta', name: 'Fettuccine Alfredo', description: 'Cream, parmesan, butter', price: 299, prepTime: 14 },
  { category: 'Pasta', name: 'Pasta in Pink Sauce', description: 'Tomato and cream, basil', price: 279, prepTime: 14 },
  { category: 'Pasta', name: 'Chicken Alfredo', description: 'Grilled chicken, cream, parmesan', price: 349, prepTime: 16, isVeg: false },
  { category: 'Pasta', name: 'Pesto Pasta', description: 'Basil pesto, pine nuts, parmesan', price: 289, prepTime: 12 },
  // Continental
  { category: 'Continental', name: 'Grilled Chicken with Herbs', description: 'Herb-marinated, mashed potato, veggies', price: 399, prepTime: 22, isVeg: false },
  { category: 'Continental', name: 'Fish and Chips', description: 'Beer-battered fish, fries, tartar', price: 379, prepTime: 20, isVeg: false },
  { category: 'Continental', name: 'Mushroom Stroganoff', description: 'Creamy mushroom in stroganoff sauce, rice', price: 299, prepTime: 15 },
  { category: 'Continental', name: 'Caesar Salad', description: 'Romaine, parmesan, croutons, Caesar dressing', price: 249, prepTime: 8 },
  { category: 'Continental', name: 'Grilled Veggie Platter', description: 'Bell peppers, zucchini, broccoli, hummus', price: 279, prepTime: 14 },
  { category: 'Continental', name: 'Garlic Bread', description: 'Toasted with butter and garlic', price: 149, prepTime: 6 },
  // Sizzlers
  { category: 'Sizzlers', name: 'Veg Sizzler', description: 'Grilled veggies, rice, sauce on sizzling plate', price: 329, prepTime: 18 },
  { category: 'Sizzlers', name: 'Paneer Sizzler', description: 'Tandoori paneer, rice, veggies, sauce', price: 349, prepTime: 20 },
  { category: 'Sizzlers', name: 'Chicken Sizzler', description: 'Grilled chicken, rice, veggies, pepper sauce', price: 399, prepTime: 22, isVeg: false },
  { category: 'Sizzlers', name: 'Fish Sizzler', description: 'Grilled fish, lemon butter, rice, veggies', price: 419, prepTime: 22, isVeg: false },
  { category: 'Sizzlers', name: 'Mushroom Sizzler', description: 'Stuffed mushrooms, rice, garlic sauce', price: 339, prepTime: 18 },
  // Sundaes & Desserts
  { category: 'Sundaes & Desserts', name: 'Chocolate Sundae', description: 'Vanilla ice cream, chocolate sauce, whipped cream', price: 180, prepTime: 5 },
  { category: 'Sundaes & Desserts', name: 'Butterscotch Sundae', description: 'Vanilla ice cream, butterscotch, nuts', price: 190, prepTime: 5 },
  { category: 'Sundaes & Desserts', name: 'Brownie Sundae', description: 'Warm brownie, ice cream, chocolate sauce', price: 220, prepTime: 6 },
  { category: 'Sundaes & Desserts', name: 'Death by Chocolate', description: 'Chocolate ice cream, brownie, fudge, choco chips', price: 249, prepTime: 6 },
  { category: 'Sundaes & Desserts', name: 'Fruit Sundae', description: 'Vanilla ice cream, seasonal fruits, honey', price: 200, prepTime: 6 },
  { category: 'Sundaes & Desserts', name: 'Tiramisu', description: 'Classic coffee-soaked mascarpone', price: 249, prepTime: 3 },
  { category: 'Sundaes & Desserts', name: 'Cheesecake', description: 'New York style, berry compote', price: 229, prepTime: 3 },
];

async function seed() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is required. Set it in server/.env or run: MONGODB_URI="..." node src/scripts/seedCafeMenu.js');
    process.exit(1);
  }

  await mongoose.connect(uri);
  const restaurant = await Restaurant.findOne({
    name: new RegExp(`^${CAFE_NAME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
  }).select('_id name').lean();

  if (!restaurant) {
    console.error(`Restaurant not found with name matching: "${CAFE_NAME}"`);
    await mongoose.disconnect();
    process.exit(1);
  }

  const restaurantId = restaurant._id;
  const existing = await MenuItem.countDocuments({ restaurantId });
  if (existing > 0) {
    console.log(`"${restaurant.name}" already has ${existing} menu items. Skipping seed to avoid duplicates.`);
    console.log('To re-seed, delete existing items first from the dashboard or DB.');
    await mongoose.disconnect();
    process.exit(0);
  }

  const toInsert = CAFE_ITEMS.map((item) => ({
    restaurantId,
    category: item.category,
    name: item.name,
    description: item.description || undefined,
    price: item.price,
    prepTime: item.prepTime ?? 10,
    isVeg: item.isVeg !== false,
    isAvailable: true,
    sortOrder: 0,
  }));

  await MenuItem.insertMany(toInsert);
  console.log(`Added ${toInsert.length} menu items for "${restaurant.name}" (${restaurantId}).`);
  await mongoose.disconnect();
  process.exit(0);
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
