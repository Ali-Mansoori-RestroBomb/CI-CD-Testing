/**
 * 9 Teas Cafe — ingredients + recipes (per-serving) pass.
 * Source: "9 Teas Cafe Menu with Recip" DOCX. Decisions (locked with owner):
 *   - Spoons (tbsp) converted: liquid 1 tbsp = 15 ml; sugar 1 tbsp = 12 g;
 *     tea powder 1 tbsp = 5 g; 1 pinch = 0.5 g; 1 tsp = 5 ml/≈2 g.
 *   - Recipes stored PER SERVING. Several source recipes are BATCH scale with no
 *     stated yield → divided by an estimated serving count (see FLAGS). All veg.
 *   - Ingredient.unit enum is kg/g/litre/ml/piece/dozen/bunch/pack → sachet/scoop/
 *     bottle/slice modelled as 'piece', packet as 'pack'.
 *
 *   node src/scripts/seed-9teas-recipes.js            # DRY RUN (counts + flags)
 *   node src/scripts/seed-9teas-recipes.js --apply
 *   node src/scripts/seed-9teas-recipes.js --apply --force   # overwrite existing recipes
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import Ingredient from '../models/Ingredient.js';
import Recipe from '../models/Recipe.js';

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');
const OWNER_EMAIL = '9teas@restrobomb.com';

// ── Ingredient master: [name, unit(enum), category(enum)] ──
const ING = [
  // liquids (ml)
  ['Water','ml','Beverages'],['Milk','ml','Dairy'],['Chocolate Syrup','ml','Beverages'],
  ['Rose Syrup','ml','Beverages'],['Strawberry Syrup','ml','Beverages'],['Pinacolada Syrup','ml','Beverages'],
  ['Mojito Mint Syrup','ml','Beverages'],['Green Apple Syrup','ml','Beverages'],['Watermelon Syrup','ml','Beverages'],
  ['Blue Curacao Syrup','ml','Beverages'],['Lemon Juice','ml','Produce'],['Tea Masala','ml','Spices'],
  ['Ginger Extract','ml','Spices'],['Cardamom Extract','ml','Spices'],['Coke','ml','Beverages'],
  ['Club Soda','ml','Beverages'],['Oil','ml','Oils'],['Schezwan Sauce','ml','Other'],
  ['Tandoori Sauce','ml','Other'],['Peri Peri Sauce','ml','Other'],['Pizza Sauce','ml','Other'],
  // solids (g)
  ['Sugar','g','Dry Goods'],['Tea Powder','g','Beverages'],['Mint Leaves','g','Produce'],['Kaju','g','Dry Goods'],
  ['Badam','g','Dry Goods'],['Butter','g','Dairy'],['Garlic Butter','g','Dairy'],['Jam','g','Other'],
  ['Mozzarella','g','Dairy'],['Process Cheese','g','Dairy'],['White Cheese','g','Dairy'],['Blend Cheese','g','Dairy'],
  ['Cheddar Cheese','g','Dairy'],['Paneer','g','Dairy'],['Onion','g','Produce'],['Tomato','g','Produce'],
  ['Capsicum','g','Produce'],['Sweet Corn','g','Produce'],['Green Peas','g','Produce'],['Green Chilli','g','Produce'],
  ['Coriander','g','Produce'],['Cabbage','g','Produce'],['Lettuce','g','Produce'],['Jalapeno','g','Produce'],
  ['Black Olives','g','Produce'],['Red Paprika','g','Produce'],['Potato Fries','g','Other'],['Nachos','g','Other'],
  ['Pasta','g','Dry Goods'],['Mayonnaise','g','Other'],['Burger Mayonnaise','g','Other'],['Pasta Sauce','g','Other'],
  ['Tomato Ketchup','g','Other'],['Green Chutney','g','Other'],['Peri Peri Masala','g','Spices'],['Chat Masala','g','Spices'],
  ['Garam Masala','g','Spices'],['Kashmiri Chilli Powder','g','Spices'],['Red Chilli Powder','g','Spices'],['Turmeric','g','Spices'],
  ['Black Pepper','g','Spices'],['Chilly Flakes','g','Spices'],['Oregano','g','Spices'],['Salt','g','Spices'],
  ['Wafer Crumbs','g','Other'],['Ice','g','Other'],
  // pieces
  ['Coffee Sachet','piece','Beverages'],['Green Tea Pouch','piece','Beverages'],['Maggi Tastemaker','piece','Dry Goods'],
  ['Maggi Magic Masala','piece','Spices'],['Ice Cream','piece','Dairy'],['Sweet Bun','piece','Bakery'],['Bread','piece','Bakery'],
  ['Burger Bun','piece','Bakery'],['Wrap Roti','piece','Bakery'],['Garlic Bread','piece','Bakery'],['Pizza Base','piece','Bakery'],
  ['Pizza Dough','piece','Bakery'],['Veg Burger Patty','piece','Other'],['Paneer Patty','piece','Other'],
  ['Double Decker Paneer Patty','piece','Other'],['Hara Bhara Kabab','piece','Other'],['Onion Rings','piece','Other'],
  ['Veg Momos','piece','Other'],['Paneer Momos','piece','Other'],['Kurkure Momos','piece','Other'],['KitKat','piece','Other'],
  ['Oreo','piece','Other'],['Parle G Biscuit','piece','Other'],['Brownie','piece','Bakery'],['Lemon','piece','Produce'],
  ['Cranberry Beer','piece','Beverages'],['Strawberry Beer','piece','Beverages'],['Peach Beer','piece','Beverages'],
  ['Mint Beer','piece','Beverages'],['Malt Beer','piece','Beverages'],
  // pack
  ['Maggi','pack','Dry Goods'],
];
const UNIT = Object.fromEntries(ING.map(([n,u]) => [n, u]));
const i = (name, qty) => ({ ing: name, qty, unit: UNIT[name] }); // recipe line, unit from ingredient

// ── Recipes: menu item name → [lines]. Quantities are PER SERVING, converted. ──
const R = {
  // TEA — Kala Classic per-cup; Desi/Masala/Ginger/Elaichi/Choco batch (water300+milk500 ≈ 8 cuttings) ÷8
  'Kala Classic': [i('Water',90), i('Sugar',12), i('Tea Powder',2.5), i('Mint Leaves',2)],
  'Desi Cutting': [i('Water',38), i('Milk',63), i('Sugar',7.5), i('Tea Powder',2.2)],
  'Masala Maar Ke': [i('Water',38), i('Milk',63), i('Sugar',7.5), i('Tea Powder',2.2), i('Tea Masala',1)],
  'Zing Zing Ginger': [i('Water',38), i('Milk',63), i('Sugar',7.5), i('Tea Powder',2.2), i('Ginger Extract',1)],
  'Suno Elaichi Ki': [i('Water',38), i('Milk',63), i('Sugar',7.5), i('Tea Powder',2.2), i('Cardamom Extract',1)],
  'Choco Chuski': [i('Water',38), i('Milk',63), i('Sugar',7.5), i('Tea Powder',2.2), i('Chocolate Syrup',6)],
  'Vitamin C Sip': [i('Water',90), i('Green Tea Pouch',1)],
  'Nature Ki Chuski': [i('Water',90), i('Lemon Juice',5), i('Sugar',12), i('Tea Powder',1), i('Lemon',0.2), i('Mint Leaves',2)],
  "Nostalgia Chai 90's": [i('Milk',110), i('Sugar',12), i('Tea Powder',2.5), i('Tea Masala',1), i('Ginger Extract',1), i('Cardamom Extract',1), i('Kaju',5), i('Badam',5), i('Sweet Bun',1)],
  // COFFEE — Regular Brew/ChocoLatte batch (milk500 ≈ 3 cups) ÷3
  'Midnight Engine': [i('Water',90), i('Coffee Sachet',2)],
  'Regular Brew': [i('Milk',165), i('Coffee Sachet',1.3), i('Sugar',12)],
  'ChocoLatte Lag Gayi': [i('Milk',165), i('Coffee Sachet',1.3), i('Sugar',12), i('Chocolate Syrup',6)],
  // SNACKS
  'Meetha Bun': [i('Sweet Bun',1), i('Butter',10)],
  'Jam Wala Love Bite': [i('Sweet Bun',1), i('Butter',10), i('Jam',15)],
  'Nani Ka Toast': [i('Bread',2), i('Butter',10)],
  'Retro Jam Toast': [i('Bread',2), i('Butter',10), i('Jam',15)],
  // BEER (1 bottle each)
  'Cranberry Beer': [i('Cranberry Beer',1)],
  'Strawberry Beer': [i('Strawberry Beer',1)],
  'Peach Beer': [i('Peach Beer',1)],
  'Mint Beer': [i('Mint Beer',1)],
  'Malt Beer': [i('Malt Beer',1)],
  // COLD COFFEE
  'Classic Cold Coffee': [i('Milk',150), i('Sugar',24), i('Coffee Sachet',2), i('Ice',100)],
  'Cold Cocoa Rush': [i('Milk',150), i('Sugar',24), i('Coffee Sachet',2), i('Chocolate Syrup',15), i('Ice',100)],
  'Break Banta Hai (KitKat)': [i('Milk',150), i('Sugar',24), i('Coffee Sachet',2), i('Chocolate Syrup',15), i('KitKat',1), i('Ice',100)],
  'Oreo On The Rocks': [i('Milk',150), i('Sugar',24), i('Coffee Sachet',2), i('Chocolate Syrup',15), i('Oreo',2), i('Ice',100)],
  'Indian Style Affagato': [i('Milk',150), i('Sugar',24), i('Coffee Sachet',2), i('Ice',100), i('Ice Cream',1)],
  'Chocolate Vanilla Vibe': [i('Milk',150), i('Sugar',24), i('Coffee Sachet',2), i('Chocolate Syrup',15), i('Ice',100), i('Ice Cream',1)],
  // MILKSHAKES
  'Parle G Shake': [i('Milk',200), i('Sugar',12), i('Ice Cream',2), i('Chocolate Syrup',15), i('Parle G Biscuit',4)],
  'Cadbury Wali Feeling': [i('Milk',200), i('Ice Cream',2), i('Sugar',12), i('Chocolate Syrup',15)],
  'Oreo Ka Pitara': [i('Milk',200), i('Ice Cream',2), i('Sugar',12), i('Chocolate Syrup',15), i('Oreo',2)],
  'Break Toh Banta Hai (KitKat)': [i('Milk',200), i('Ice Cream',2), i('Sugar',12), i('Chocolate Syrup',15), i('KitKat',1)],
  'Gulabi Gulzar': [i('Milk',180), i('Ice Cream',3), i('Rose Syrup',30)],
  'Berrilicious': [i('Milk',180), i('Ice Cream',3), i('Strawberry Syrup',30)],
  'Nostalgia Combo (KitKat Oreo)': [i('Milk',200), i('Ice Cream',2), i('Sugar',12), i('Chocolate Syrup',15), i('Oreo',2), i('KitKat',1)],
  'Tropical Throwback': [i('Milk',180), i('Ice Cream',3), i('Pinacolada Syrup',30)],
  'Brownie Bliss': [i('Milk',200), i('Ice Cream',2), i('Sugar',12), i('Chocolate Syrup',15), i('Brownie',0.5)],
  // MOCKTAILS
  'Thanda Bole Toh Coca Cola (250 ml)': [i('Coke',200), i('Ice',100)],
  'Mint Magic Mojito': [i('Mint Leaves',6), i('Lemon',0.5), i('Mojito Mint Syrup',30), i('Lemon Juice',10), i('Ice',100), i('Club Soda',150)],
  'Desi Summer Sip (Lemon Ice Tea)': [i('Water',130), i('Sugar',24), i('Tea Powder',2), i('Lemon Juice',15), i('Ice',100), i('Lemon',0.4), i('Mint Leaves',2)],
  'Melon Masti': [i('Mint Leaves',6), i('Lemon',0.5), i('Mojito Mint Syrup',15), i('Watermelon Syrup',25), i('Ice',100), i('Club Soda',150)],
  'Apple Tapka': [i('Mint Leaves',6), i('Lemon',0.5), i('Mojito Mint Syrup',15), i('Green Apple Syrup',25), i('Ice',100), i('Club Soda',150)],
  'Arabian Andaaz': [i('Mint Leaves',6), i('Lemon',0.5), i('Mojito Mint Syrup',10), i('Blue Curacao Syrup',20), i('Lemon Juice',10), i('Ice',100), i('Club Soda',150)],
  '90s Bijli': [i('Mint Leaves',6), i('Lemon',0.5), i('Green Apple Syrup',15), i('Blue Curacao Syrup',15), i('Mojito Mint Syrup',10), i('Lemon Juice',10), i('Ice',100), i('Club Soda',150)],
  // GARLIC BREAD
  'Lehsuniya Toast': [i('Garlic Bread',4), i('Garlic Butter',15), i('Chilly Flakes',1), i('Cabbage',10), i('Tomato Ketchup',15)],
  'Cheesy Lehsuniya Bread': [i('Garlic Bread',4), i('Garlic Butter',15), i('Mozzarella',30), i('Chilly Flakes',1), i('Cabbage',10), i('Tomato Ketchup',15)],
  'Lehsuniya Pitara Bread (Stuffed)': [i('Pizza Dough',1), i('Garlic Butter',15), i('Mozzarella',40), i('Process Cheese',20), i('Sweet Corn',20), i('Jalapeno',10), i('Oregano',1), i('Tomato Ketchup',15)],
  // NACHOS
  'Bambaiya Masala Nachos': [i('Nachos',100), i('Onion',20), i('Tomato',20), i('Capsicum',20), i('Mayonnaise',20), i('Peri Peri Masala',3), i('Chat Masala',2), i('Process Cheese',20)],
  'Cheesy Chatori Nachos': [i('Nachos',100), i('Onion',20), i('Tomato',20), i('Capsicum',20), i('Mayonnaise',20), i('White Cheese',20), i('Process Cheese',20), i('Chat Masala',2)],
  // FRIES
  'Desi Aloo Stick': [i('Potato Fries',150), i('Salt',1), i('Tomato Ketchup',15), i('Oil',15)],
  'Bambaiya Masala Stick (Peri Peri)': [i('Potato Fries',150), i('Salt',1), i('Peri Peri Masala',3), i('Tomato Ketchup',15), i('Oil',15)],
  'Fries With Mayo': [i('Potato Fries',150), i('Salt',1), i('Mayonnaise',20), i('Oil',15)],
  'Cheese Fries': [i('Potato Fries',150), i('Salt',1), i('White Cheese',20), i('Process Cheese',20), i('Oil',15)],
  'Peri Peri Fries With Mayo': [i('Potato Fries',150), i('Salt',1), i('Peri Peri Masala',3), i('Mayonnaise',20), i('Oil',15)],
  // TASTY BITES
  'Crispy Onion Ring': [i('Onion Rings',6), i('Cabbage',15), i('Schezwan Sauce',15), i('Mayonnaise',15), i('Oil',15)],
  'Hara Bhara Kabab': [i('Hara Bhara Kabab',6), i('Cabbage',15), i('Green Chutney',15), i('Mayonnaise',15), i('Oil',15)],
  'Double Dekkar Paneer': [i('Double Decker Paneer Patty',2), i('Cabbage',15), i('Schezwan Sauce',15), i('Mayonnaise',15), i('Oil',15)],
  // WRAPS
  'Shakahari Wraps': [i('Wrap Roti',1), i('Veg Burger Patty',1), i('Onion',20), i('Tomato',20), i('Lettuce',15), i('Mayonnaise',15), i('Chat Masala',1), i('Schezwan Sauce',10), i('Oil',15)],
  'Wrap Burger': [i('Wrap Roti',1), i('Veg Burger Patty',1), i('Lettuce',15), i('Tomato',20), i('Onion',20), i('Burger Mayonnaise',15), i('Tomato Ketchup',15), i('Oil',15)],
  'Shakahari Paneer Wraps': [i('Wrap Roti',1), i('Paneer',60), i('Onion',20), i('Tomato',20), i('Butter',15), i('Kashmiri Chilli Powder',1), i('Garam Masala',1), i('Maggi Magic Masala',0.5), i('Mayonnaise',15), i('Process Cheese',15), i('Schezwan Sauce',10)],
  // MAGGIE
  'Basic Bachpan Maggie': [i('Maggi',1), i('Maggi Tastemaker',1), i('Maggi Magic Masala',0.25), i('Mayonnaise',10), i('Chilly Flakes',1)],
  'Jaadu Tona Maggie': [i('Maggi',1), i('Onion',20), i('Capsicum',20), i('Maggi Tastemaker',1), i('Maggi Magic Masala',1), i('Coriander',2)],
  'Sabzi Wali Maggie': [i('Maggi',1), i('Onion',15), i('Tomato',15), i('Capsicum',15), i('Sweet Corn',15), i('Green Peas',15), i('Maggi Tastemaker',1), i('Maggi Magic Masala',0.25), i('Coriander',2)],
  'Mirchi Maar Ke Maggie': [i('Maggi',1), i('Onion',15), i('Tomato',15), i('Capsicum',15), i('Sweet Corn',15), i('Maggi Tastemaker',1), i('Schezwan Sauce',30), i('Mayonnaise',15), i('Process Cheese',15)],
  'Cheesy Maggie': [i('Maggi',1), i('Onion',15), i('Tomato',15), i('Capsicum',15), i('Sweet Corn',15), i('Maggi Tastemaker',1), i('Maggi Magic Masala',0.25), i('Mayonnaise',30), i('White Cheese',15), i('Process Cheese',15)],
  'Masala Cheese Maggie': [i('Maggi',1), i('Onion',15), i('Tomato',15), i('Capsicum',15), i('Sweet Corn',15), i('Maggi Tastemaker',1), i('Maggi Magic Masala',1), i('Mayonnaise',20), i('White Cheese',15), i('Process Cheese',15)],
  // MOMOS
  'Shakahari Fried Momos': [i('Veg Momos',6), i('Mayonnaise',10), i('Schezwan Sauce',15), i('Cabbage',15), i('Oil',15)],
  'Bambaiya Masala Fried Momos': [i('Veg Momos',6), i('Peri Peri Sauce',25), i('Mayonnaise',10), i('Schezwan Sauce',15), i('Oil',15)],
  'Angaara Fried Momos': [i('Veg Momos',6), i('Tandoori Sauce',25), i('Mayonnaise',10), i('Schezwan Sauce',15), i('Oil',15)],
  'Paneer Fried Momos': [i('Paneer Momos',6), i('Mayonnaise',10), i('Schezwan Sauce',15), i('Cabbage',15), i('Oil',15)],
  'Kurkure Fried Momos': [i('Kurkure Momos',6), i('Mayonnaise',10), i('Schezwan Sauce',15), i('Cabbage',15), i('Oil',15)],
  'Indian Style Masala Momos': [i('Veg Momos',6), i('Onion',15), i('Tomato',15), i('Capsicum',15), i('Schezwan Sauce',20), i('Maggi Magic Masala',0.5), i('Mayonnaise',10), i('Oil',15)],
  // BURGERS
  'Keto Burger': [i('Lettuce',20), i('Onion',15), i('Tomato',15), i('Veg Burger Patty',1), i('Burger Mayonnaise',15), i('Oil',15)],
  'Desi Andaaz Burger': [i('Burger Bun',1), i('Veg Burger Patty',1), i('Lettuce',10), i('Onion',15), i('Tomato',15), i('Burger Mayonnaise',15), i('Tomato Ketchup',10), i('Oil',15)],
  'Oye Hoye Cheese Burger': [i('Burger Bun',1), i('Veg Burger Patty',1), i('Process Cheese',15), i('Lettuce',10), i('Onion',15), i('Tomato',15), i('Burger Mayonnaise',15), i('Tomato Ketchup',10), i('Oil',15)],
  'Angaara Burger': [i('Burger Bun',1), i('Veg Burger Patty',1), i('Process Cheese',15), i('Lettuce',10), i('Onion',15), i('Tomato',15), i('Tandoori Sauce',20), i('Mayonnaise',15), i('Tomato Ketchup',10), i('Oil',15)],
  'Bambaiya Masala Burger': [i('Burger Bun',1), i('Veg Burger Patty',1), i('Process Cheese',15), i('Lettuce',10), i('Onion',15), i('Tomato',15), i('Peri Peri Sauce',20), i('Mayonnaise',15), i('Tomato Ketchup',10), i('Oil',15)],
  'Mirchi Maar Ke Burger': [i('Burger Bun',1), i('Veg Burger Patty',1), i('Process Cheese',15), i('Lettuce',10), i('Onion',15), i('Tomato',15), i('Schezwan Sauce',20), i('Mayonnaise',15), i('Tomato Ketchup',10), i('Oil',15)],
  'Paneer Patty Burger': [i('Burger Bun',1), i('Paneer Patty',1), i('Lettuce',10), i('Onion',15), i('Tomato',15), i('Burger Mayonnaise',15), i('Tomato Ketchup',10), i('Oil',15)],
  'Double Dekkar Paneer Burger': [i('Burger Bun',1), i('Double Decker Paneer Patty',1), i('Lettuce',10), i('Onion',15), i('Tomato',15), i('Burger Mayonnaise',15), i('Tomato Ketchup',10), i('Oil',15)],
  // PASTA
  'Indian Style Pasta': [i('Pasta',100), i('Butter',15), i('Onion',20), i('Tomato',20), i('Capsicum',20), i('Sweet Corn',20), i('Green Chilli',5), i('Turmeric',1), i('Maggi Magic Masala',1), i('Coriander',2)],
  'Penne Wala Pyaar': [i('Pasta',100), i('Pasta Sauce',30), i('Mayonnaise',15), i('Chilly Flakes',1)],
  'Penne Ka Pyaar Cheese': [i('Pasta',100), i('Pasta Sauce',30), i('White Cheese',20), i('Process Cheese',20), i('Chilly Flakes',1)],
  'Mirchi Maar Ke Pasta': [i('Pasta',100), i('Butter',15), i('Onion',20), i('Tomato',20), i('Capsicum',20), i('Sweet Corn',20), i('Schezwan Sauce',30), i('Mayonnaise',20), i('Process Cheese',15)],
  'Safed Collar Pasta': [i('Pasta',100), i('Butter',15), i('Onion',20), i('Capsicum',20), i('Sweet Corn',20), i('Tomato',20), i('Mayonnaise',30), i('White Cheese',20), i('Process Cheese',20), i('Chilly Flakes',1), i('Oregano',1), i('Salt',1), i('Black Pepper',1), i('Sugar',2), i('Garlic Bread',1)],
  'Red Sauce Pasta': [i('Pasta',100), i('Butter',15), i('Onion',20), i('Capsicum',20), i('Sweet Corn',20), i('Tomato',20), i('Mayonnaise',30), i('White Cheese',20), i('Process Cheese',20), i('Chilly Flakes',1), i('Oregano',1), i('Salt',1), i('Black Pepper',1), i('Sugar',2), i('Pasta Sauce',15), i('Red Chilli Powder',2), i('Garlic Bread',1)],
  'Mahila Special Pasta': [i('Pasta',100), i('Butter',15), i('Onion',20), i('Capsicum',20), i('Sweet Corn',20), i('Tomato',20), i('Mayonnaise',30), i('White Cheese',20), i('Process Cheese',20), i('Chilly Flakes',1), i('Oregano',1), i('Salt',1), i('Black Pepper',1), i('Sugar',2), i('Pasta Sauce',8), i('Red Chilli Powder',1), i('Garlic Bread',1)],
  // SANDWICH
  'Creamy Mayo': [i('Bread',2), i('Capsicum',30), i('Onion',30), i('Tomato',30), i('Mayonnaise',20), i('Chat Masala',2), i('Wafer Crumbs',5), i('Chilly Flakes',1)],
  'Fiery Fusion': [i('Bread',2), i('Capsicum',30), i('Onion',30), i('Tomato',30), i('Mayonnaise',30), i('Chat Masala',2), i('Kashmiri Chilli Powder',2), i('Wafer Crumbs',5), i('Chilly Flakes',1)],
  'Shakahari Cheese Sandwich': [i('Bread',2), i('Capsicum',30), i('Onion',30), i('Tomato',30), i('Mayonnaise',15), i('Blend Cheese',15), i('Chat Masala',2), i('Process Cheese',10)],
  'Bambaiya Cheese': [i('Bread',2), i('Capsicum',30), i('Onion',30), i('Tomato',30), i('Mayonnaise',30), i('Peri Peri Masala',5), i('Chat Masala',3), i('Butter',10), i('Process Cheese',10)],
  'Chatpata Club Grilled': [i('Bread',3), i('Cabbage',20), i('Mayonnaise',15), i('Chat Masala',3), i('Onion',25), i('Tomato',25), i('Butter',10), i('Process Cheese',10), i('Potato Fries',70)],
  'Cheesy Grilled': [i('Bread',3), i('Capsicum',50), i('Onion',50), i('Tomato',50), i('Mayonnaise',30), i('Blend Cheese',30), i('Process Cheese',15), i('Chat Masala',3), i('Butter',10)],
  'Pahadi Grilled': [i('Bread',3), i('Capsicum',50), i('Onion',50), i('Tomato',50), i('Mayonnaise',30), i('White Cheese',30), i('Chat Masala',4), i('Kashmiri Chilli Powder',2), i('Butter',10)],
  'Grilled Paneer Bliss': [i('Bread',3), i('Capsicum',50), i('Onion',50), i('Tomato',50), i('Paneer',30), i('Mayonnaise',30), i('Blend Cheese',30), i('Process Cheese',10), i('Chat Masala',3), i('Butter',10)],
  'Melting Masti Paneer': [i('Bread',2), i('Onion',20), i('Tomato',20), i('Capsicum',20), i('Paneer',60), i('Butter',15), i('Sweet Corn',20), i('Mayonnaise',20), i('Chat Masala',2), i('Kashmiri Chilli Powder',1), i('Black Pepper',1), i('Maggi Magic Masala',0.5), i('Process Cheese',15), i('Mozzarella',15)],
};

// ── PIZZA generation: base+cheese per size + scaled toppings (doc gave no qty → ESTIMATED) ──
const PIZZA_SIZE = { '(6")': { f: 1, sauce: 30, mozz: 50 }, '(8")': { f: 1.6, sauce: 45, mozz: 80 }, '(10")': { f: 2.4, sauce: 60, mozz: 120 } };
const PIZZAS = {
  'Retro Queen (Margherita)': { sauce: 'Pizza Sauce', t: [['Black Pepper', 1]] },
  'Pyaaz Wali Patakha': { sauce: 'Pizza Sauce', t: [['Onion', 20]] },
  'Makkai Maar Ke': { sauce: 'Pizza Sauce', t: [['Sweet Corn', 20]] },
  'Teekha Tadka': { sauce: 'Pizza Sauce', t: [['Onion', 20], ['Green Chilli', 3], ['Chilly Flakes', 1]] },
  'Jalwa Jalapeno': { sauce: 'Pizza Sauce', t: [['Onion', 20], ['Jalapeno', 10]] },
  'Sabji Special': { sauce: 'Pizza Sauce', t: [['Onion', 20], ['Capsicum', 20], ['Tomato', 20], ['Sweet Corn', 20], ['Black Olives', 10]] },
  'Bambaiya Masala Pizza': { sauce: 'Peri Peri Sauce', t: [['Onion', 20], ['Red Paprika', 10], ['Black Olives', 10]] },
  'Paneer-e-Pizza': { sauce: 'Pizza Sauce', t: [['Onion', 20], ['Capsicum', 20], ['Tomato', 20], ['Paneer', 30]] },
  'Paneer Makhan Maar Ke': { sauce: 'Pizza Sauce', t: [['Onion', 20], ['Paneer', 30], ['Butter', 5], ['Coriander', 2]] },
  'Angaaron Ka Pizza': { sauce: 'Tandoori Sauce', t: [['Onion', 20], ['Capsicum', 20], ['Jalapeno', 10], ['Coriander', 2]] },
  'Bambaiya Paneer Masala': { sauce: 'Peri Peri Sauce', t: [['Paneer', 30], ['Onion', 20], ['Red Paprika', 10], ['Black Olives', 10]] },
  'Angara 4 Cheese': { sauce: 'Tandoori Sauce', t: [['Process Cheese', 15], ['Blend Cheese', 15], ['Cheddar Cheese', 15]] },
  '4 Cheese Wala Pagalpan': { sauce: 'Pizza Sauce', t: [['Process Cheese', 15], ['Blend Cheese', 15], ['Cheddar Cheese', 15]] },
  'Paneer Angara': { sauce: 'Tandoori Sauce', t: [['Onion', 20], ['Capsicum', 20], ['Jalapeno', 10], ['Paneer', 30]] },
};
const round1 = (n) => Math.round(n * 10) / 10;
for (const [name, def] of Object.entries(PIZZAS)) {
  for (const [sz, cfg] of Object.entries(PIZZA_SIZE)) {
    R[`${name} ${sz}`] = [
      i('Pizza Base', 1), i(def.sauce, cfg.sauce), i('Mozzarella', cfg.mozz),
      ...def.t.map(([ing, base6]) => i(ing, round1(base6 * cfg.f))),
    ];
  }
}
R["Nostalgia 90's Special Pizza"] = [i('Pizza Base',1), i('Pizza Sauce',60), i('Mozzarella',120), i('Onion',35), i('Capsicum',35), i('Paneer',50), i('Sweet Corn',25), i('Black Olives',15), i('Jalapeno',15)];

const FLAGS = [
  'Tea (Desi Cutting & flavoured) recipes were BATCH (water300+milk500) → divided by ~8 cuttings/batch.',
  'Coffee (Regular Brew/ChocoLatte) batch (milk500) → divided by ~3 cups (≈1.3 sachet/cup).',
  'ALL pizza topping quantities are ESTIMATES — the recipe doc lists toppings but no amounts (6"/8"/10" scaled ×1 / ×1.6 / ×2.4).',
  '"Indian Style Masala Momos" had no recipe in the doc — estimated from the masala-momo pattern.',
  'Nostalgia 90\'s Special Pizza had no topping list — estimated as a loaded house pizza.',
  'Frying oil modelled as ~15 ml absorbed per fried item (actual absorption varies).',
  'Combos (6) intentionally have NO recipe — they are bundles of other items.',
];

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const restaurant = await Restaurant.findOne({ 'owner.email': OWNER_EMAIL });
  if (!restaurant) { console.error('Restaurant not found'); process.exit(1); }
  const rid = restaurant._id;

  console.log(`\n🍵 9 Teas recipes  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}${FORCE ? ' [FORCE]' : ''}`);
  console.log(`   ${ING.length} ingredients · ${Object.keys(R).length} recipes to map\n`);

  // 1. Ingredients
  const ingMap = {};
  let ingAdded = 0;
  for (const [name, unit, category] of ING) {
    let doc = await Ingredient.findOne({ restaurantId: rid, name }).lean();
    if (!doc) {
      if (APPLY) doc = await Ingredient.create({ restaurantId: rid, name, unit, category, currentStock: 0, minimumStock: 0, costPerUnit: 0, isActive: true });
      ingAdded++;
    }
    ingMap[name] = doc?._id || `(new:${name})`;
  }
  console.log(`1. Ingredients → ${ingAdded} ${APPLY ? 'created' : 'to create'} / ${ING.length} total`);

  // 2. Recipes
  const items = await MenuItem.find({ restaurantId: rid }).select('name').lean();
  const itemByName = Object.fromEntries(items.map((it) => [it.name, it._id]));
  let recAdded = 0, recSkip = 0, noItem = [], missingIng = new Set();
  for (const [itemName, lines] of Object.entries(R)) {
    const menuItemId = itemByName[itemName];
    if (!menuItemId) { noItem.push(itemName); continue; }
    const existing = await Recipe.findOne({ restaurantId: rid, menuItemId }).lean();
    if (existing && !FORCE) { recSkip++; continue; }
    for (const l of lines) if (!UNIT[l.ing]) missingIng.add(l.ing);
    const ingredients = lines.map((l) => ({ ingredientId: ingMap[l.ing], quantity: l.qty, unit: l.unit }));
    if (APPLY) {
      if (existing) await Recipe.updateOne({ _id: existing._id }, { $set: { ingredients, yield: 1 } });
      else await Recipe.create({ restaurantId: rid, menuItemId, ingredients, yield: 1 });
    }
    recAdded++;
  }
  console.log(`2. Recipes → ${recAdded} ${APPLY ? 'written' : 'to write'} / ${recSkip} existing-skipped / ${Object.keys(R).length} total`);
  if (noItem.length) console.log(`   ⚠ ${noItem.length} recipe names had NO matching menu item: ${noItem.slice(0,8).join(', ')}${noItem.length>8?'…':''}`);
  if (missingIng.size) console.log(`   ⚠ ingredients referenced but not in master: ${[...missingIng].join(', ')}`);

  console.log('\nFLAGS / assumptions:');
  FLAGS.forEach((f) => console.log('  • ' + f));
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  else console.log('\n✓ Ingredients + recipes written. Owner can adjust quantities & set stock/cost.');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
