import type { Dict } from "../i18n-core";

/** Recently viewed, photo zoom, quick view, recent/trending searches, compare, save for later, delivery date, offline banner. */
export const browse: Dict = {
  "browse.recent.title": { en: "Recently viewed", hi: "हाल ही में देखे गए" },
  "browse.recent.clear": { en: "Clear", hi: "हटाएँ" },
  "browse.zoom.open": { en: "Zoom photo", hi: "फ़ोटो बड़ी करें" },
  "browse.zoom.label": { en: "Photo of {title}", hi: "{title} की फ़ोटो" },
  "browse.zoom.hint": { en: "Pinch, scroll or double-tap to zoom", hi: "ज़ूम के लिए पिंच, स्क्रॉल या दो बार टैप करें" },
  "browse.quick.open": { en: "Quick view", hi: "झलक देखें" },
  "browse.quick.label": { en: "Quick view: {title}", hi: "झलक: {title}" },
  "browse.quick.details": { en: "View full details", hi: "पूरी जानकारी देखें" },
  "browse.quick.error": { en: "Couldn't load this product. Please try again.", hi: "यह उत्पाद लोड नहीं हो सका। कृपया फिर से कोशिश करें।" },
  "browse.search.recent": { en: "Recent searches", hi: "हाल की खोजें" },
  "browse.search.trending": { en: "Trending", hi: "ट्रेंडिंग" },
  "browse.search.clear": { en: "Clear all", hi: "सब हटाएँ" },
  "browse.search.remove": { en: "Remove {q}", hi: "{q} हटाएँ" },

  // Compare products
  "browse.compare.add": { en: "Add to compare", hi: "तुलना में जोड़ें" },
  "browse.compare.added": { en: "Added to compare", hi: "तुलना में जोड़ा गया" },
  "browse.compare.removeLabel": { en: "Remove {title} from compare", hi: "{title} को तुलना से हटाएँ" },
  "browse.compare.full": { en: "You can compare up to 3 products. Remove one first.", hi: "आप 3 उत्पादों तक की तुलना कर सकते हैं। पहले एक हटाएँ।" },
  "browse.compare.tray": { en: "Products to compare", hi: "तुलना के लिए उत्पाद" },
  "browse.compare.go": { en: "Compare ({n})", hi: "तुलना करें ({n})" },
  "browse.compare.clear": { en: "Clear compare list", hi: "तुलना सूची खाली करें" },
  "browse.compare.title": { en: "Compare products", hi: "उत्पादों की तुलना" },
  "browse.compare.sub": { en: "Up to 3 products side by side. Prices and stock are live.", hi: "3 उत्पाद तक साथ-साथ। कीमत और स्टॉक लाइव हैं।" },
  "browse.compare.empty": { en: "Nothing to compare yet", hi: "अभी तुलना के लिए कुछ नहीं है" },
  "browse.compare.emptyHint": { en: "Open any product and tap “Add to compare”.", hi: "कोई भी उत्पाद खोलें और “तुलना में जोड़ें” दबाएँ।" },
  "browse.compare.addMore": { en: "Add one more product to compare it side by side.", hi: "साथ-साथ तुलना के लिए एक और उत्पाद जोड़ें।" },
  "browse.compare.product": { en: "Product", hi: "उत्पाद" },
  "browse.compare.price": { en: "Price", hi: "कीमत" },
  "browse.compare.rating": { en: "Rating", hi: "रेटिंग" },
  "browse.compare.ratings": { en: "{n} ratings", hi: "{n} रेटिंग" },
  "browse.compare.seller": { en: "Seller", hi: "विक्रेता" },
  "browse.compare.shipsFrom": { en: "Ships from", hi: "यहाँ से भेजा जाता है" },
  "browse.compare.stock": { en: "Availability", hi: "उपलब्धता" },
  "browse.compare.lowest": { en: "Lowest price", hi: "सबसे कम कीमत" },
  "browse.compare.topRated": { en: "Top rated", hi: "सबसे अच्छी रेटिंग" },
  "browse.compare.remove": { en: "Remove", hi: "हटाएँ" },
  "browse.compare.browse": { en: "Browse products", hi: "उत्पाद देखें" },

  // Save for later (cart)
  "browse.saved.save": { en: "Save for later", hi: "बाद के लिए रखें" },
  "browse.saved.saveLabel": { en: "Save {title} for later", hi: "{title} को बाद के लिए रखें" },
  "browse.saved.title": { en: "Saved for later ({n})", hi: "बाद के लिए रखा गया ({n})" },
  "browse.saved.move": { en: "Move to cart", hi: "कार्ट में डालें" },
  "browse.saved.moveLabel": { en: "Move {title} to cart", hi: "{title} को कार्ट में डालें" },
  "browse.saved.removeLabel": { en: "Remove {title} from saved items", hi: "{title} को रखे गए सामान से हटाएँ" },

  // Delivery date on the product page
  "browse.delivery.check": { en: "Check delivery date", hi: "डिलीवरी की तारीख़ देखें" },
  "browse.delivery.pincode": { en: "Pincode", hi: "पिनकोड" },
  "browse.delivery.go": { en: "Check", hi: "देखें" },
  "browse.delivery.change": { en: "Change", hi: "बदलें" },
  "browse.delivery.byTo": { en: "Delivery by {date} to {pin}", hi: "{pin} पर {date} तक डिलीवरी" },
  "browse.delivery.no": { en: "Sorry, we don't deliver to {pin} yet", hi: "माफ़ करें, हम अभी {pin} पर डिलीवरी नहीं करते" },
  "browse.delivery.invalid": { en: "Enter a valid 6-digit pincode", hi: "सही 6 अंकों का पिनकोड डालें" },

  // Share a wishlist
  "browse.wish.share": { en: "Share wishlist", hi: "विशलिस्ट शेयर करें" },
  "browse.wish.shareTitle": { en: "My Bazaar wishlist", hi: "मेरी Bazaar विशलिस्ट" },
  "browse.wish.shareText": { en: "Here's my wishlist on Bazaar", hi: "Bazaar पर यह मेरी विशलिस्ट है" },
  "browse.wish.sharedTitle": { en: "A wishlist shared with you", hi: "आपके साथ शेयर की गई विशलिस्ट" },
  "browse.wish.sharedSub": { en: "{n} items. Tap a heart to save any of them to your own wishlist.", hi: "{n} आइटम। किसी को अपनी विशलिस्ट में सेव करने के लिए दिल दबाएँ।" },
  "browse.wish.sharedEmpty": { en: "This wishlist is empty", hi: "यह विशलिस्ट खाली है" },
  "browse.wish.saveAll": { en: "Save all to my wishlist", hi: "सब मेरी विशलिस्ट में सेव करें" },
  "browse.wish.savedAll": { en: "Saved to your wishlist", hi: "आपकी विशलिस्ट में सेव हो गया" },

  // Gift finder
  "browse.gift.title": { en: "Gift finder", hi: "गिफ़्ट खोजें" },
  "browse.gift.sub": { en: "Pick who it's for or the occasion. Prices and stock are live.", hi: "किसके लिए या कौन-सा मौका है, चुनें। कीमत और स्टॉक लाइव हैं।" },
  "browse.gift.find": { en: "Find a gift", hi: "तोहफ़ा ढूँढें" },
  "browse.gift.all": { en: "All gifts", hi: "सभी गिफ़्ट" },
  "browse.gift.seeAll": { en: "Open gift finder", hi: "गिफ़्ट खोजें खोलें" },
  "browse.gift.count": { en: "{n} gift ideas", hi: "{n} गिफ़्ट सुझाव" },
  "browse.gift.empty": { en: "No gift ideas here right now", hi: "अभी यहाँ कोई गिफ़्ट सुझाव नहीं" },
  "browse.gift.occasions": { en: "Gift occasions", hi: "गिफ़्ट के मौके" },
  "browse.gift.mom": { en: "For mom", hi: "माँ के लिए" },
  "browse.gift.dad": { en: "For dad", hi: "पापा के लिए" },
  "browse.gift.brother": { en: "For brother", hi: "भाई के लिए" },
  "browse.gift.diwali": { en: "Diwali", hi: "दिवाली" },
  "browse.gift.wedding": { en: "Wedding", hi: "शादी" },
  "browse.gift.home": { en: "Housewarming", hi: "गृहप्रवेश" },
  "browse.gift.under1000": { en: "Under ₹1,000", hi: "₹1,000 से कम" },

  // Goes well with (product page)
  "browse.related.title": { en: "Goes well with", hi: "इसके साथ अच्छा लगेगा" },

  // Shop page header
  "browse.shop.products.one": { en: "{n} product", hi: "{n} उत्पाद" },
  "browse.shop.products.many": { en: "{n} products", hi: "{n} उत्पाद" },

  // Christmas & New Year look and store
  "browse.xmas.toggle": { en: "Christmas look", hi: "क्रिसमस वाला रूप" },
  "browse.xmas.on": { en: "On", hi: "चालू" },
  "browse.xmas.off": { en: "Off", hi: "बंद" },
  "browse.xmas.greet": { en: "🎄 Merry Christmas & Happy New Year 2027", hi: "🎄 क्रिसमस और नए साल 2027 की शुभकामनाएँ" },
  "browse.xmas.kicker": { en: "Christmas & New Year", hi: "क्रिसमस और नया साल" },
  "browse.xmas.heroTitle": { en: "Christmas & New Year Store", hi: "क्रिसमस और नए साल की दुकान" },
  "browse.xmas.heroSub": { en: "Gifts, decor and toys", hi: "तोहफ़े, सजावट और खिलौने" },
  "browse.xmas.cta": { en: "Shop the collection", hi: "कलेक्शन देखें" },
  "browse.xmas.title": { en: "Christmas & New Year", hi: "क्रिसमस और नया साल" },
  "browse.xmas.sub": { en: "Trees and decor, cosy wear, toys, gifts and New Year party supplies from {n} makers.", hi: "पेड़ और सजावट, गर्म कपड़े, खिलौने, तोहफ़े और नए साल की पार्टी का सामान, {n} कारीगरों से।" },
  "browse.xmas.groups": { en: "Christmas & New Year groups", hi: "क्रिसमस और नए साल के समूह" },
  "browse.xmas.all": { en: "Everything", hi: "सब कुछ" },
  "browse.xmas.decor": { en: "Decor", hi: "सजावट" },
  "browse.xmas.wear": { en: "Caps & wear", hi: "टोपी और कपड़े" },
  "browse.xmas.toys": { en: "Toys", hi: "खिलौने" },
  "browse.xmas.gifts": { en: "Gifts & treats", hi: "तोहफ़े और मिठाई" },
  "browse.xmas.newyear": { en: "New Year party", hi: "नए साल की पार्टी" },
  "browse.xmas.count": { en: "{n} items", hi: "{n} आइटम" },
  "browse.xmas.shops": { en: "Shop by maker", hi: "कारीगर के हिसाब से देखें" },
  "browse.gift.christmas": { en: "Christmas", hi: "क्रिसमस" },

  // Install as an app
  "browse.install": { en: "Install the app", hi: "ऐप इंस्टॉल करें" },

  // Connection
  "browse.offline": { en: "You're offline. Some things may not load until you reconnect.", hi: "आप ऑफ़लाइन हैं। दोबारा कनेक्ट होने तक कुछ चीज़ें लोड नहीं हो सकतीं।" },
  "browse.online": { en: "Back online", hi: "फिर से ऑनलाइन" },
};
